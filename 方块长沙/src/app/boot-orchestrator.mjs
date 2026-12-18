/**
 * Extensible DAG boot stage orchestrator (L5 app layer).
 *
 * Responsibilities:
 * - Dependency-graph registration without hardcoded city/app stages.
 * - Automatic missing-dependency and cycle detection before execution.
 * - Maximum-concurrency topological execution with strict single-run idempotency.
 * - Critical-stage failure propagation (blocks downstream) vs non-critical degradation.
 * - Per-stage timing, read-only snapshots, and deterministic disposal.
 *
 * Headless-safe: zero DOM globals, zero PointLight, zero requestAnimationFrame.
 */

export const BOOT_STAGE_STATUS = Object.freeze({
  PENDING: "pending",
  RUNNING: "running",
  DONE: "done",
  FAILED: "failed",
  SKIPPED: "skipped",
});

export const BOOT_ORCHESTRATOR_STATUS = Object.freeze({
  IDLE: "idle",
  RUNNING: "running",
  READY: "ready",
  DEGRADED: "degraded",
  FAILED: "failed",
  DISPOSED: "disposed",
});

function defaultNow() {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

function createBootError(code, message, details = null) {
  const err = new Error(message);
  err.name = "BootOrchestratorError";
  err.code = code;
  if (details !== null) {
    err.details = details;
  }
  return err;
}

function serializeError(err) {
  if (!err) return null;
  if (err instanceof Error) {
    return Object.freeze({
      name: err.name || "Error",
      message: err.message || String(err),
      code: err.code ?? null,
    });
  }
  return Object.freeze({
    name: "Error",
    message: String(err),
    code: null,
  });
}

function normalizeDependsOn(dependsOn) {
  if (dependsOn === undefined || dependsOn === null) {
    return [];
  }
  if (!Array.isArray(dependsOn)) {
    throw new TypeError("dependsOn must be an array of stage ids");
  }
  const seen = new Set();
  const list = [];
  for (const dep of dependsOn) {
    if (typeof dep !== "string" || dep.trim().length === 0) {
      throw new TypeError(`Invalid dependency id: ${String(dep)}`);
    }
    if (!seen.has(dep)) {
      seen.add(dep);
      list.push(dep);
    }
  }
  return list;
}

function findDependencyCycle(stagesMap) {
  // 0 = unvisited, 1 = visiting, 2 = visited
  const color = new Map();
  const stack = [];
  const stackIndex = new Map();

  function dfs(stageId) {
    color.set(stageId, 1);
    stackIndex.set(stageId, stack.length);
    stack.push(stageId);

    const stage = stagesMap.get(stageId);
    for (const depId of stage.dependsOn) {
      if (!stagesMap.has(depId)) continue;
      const depColor = color.get(depId) ?? 0;
      if (depColor === 1) {
        const start = stackIndex.get(depId);
        return [...stack.slice(start), depId];
      }
      if (depColor === 0) {
        const cycle = dfs(depId);
        if (cycle) return cycle;
      }
    }

    stack.pop();
    stackIndex.delete(stageId);
    color.set(stageId, 2);
    return null;
  }

  for (const stageId of stagesMap.keys()) {
    if ((color.get(stageId) ?? 0) === 0) {
      const cycle = dfs(stageId);
      if (cycle) return cycle;
    }
  }
  return null;
}

export function createBootOrchestrator({ now = defaultNow } = {}) {
  if (typeof now !== "function") {
    throw new TypeError("now must be a function");
  }

  const stages = new Map();
  const stageOrder = [];
  const executionOrder = [];
  const results = new Map();
  const activeTimers = new Set();

  let status = BOOT_ORCHESTRATOR_STATUS.IDLE;
  let startedAt = null;
  let endedAt = null;
  let runPromise = null;
  let finalResult = null;
  let settleActiveRun = null;
  let disposed = false;
  let abortController = typeof AbortController === "function" ? new AbortController() : null;

  function buildStageSnapshot(stage) {
    return Object.freeze({
      id: stage.id,
      dependsOn: Object.freeze([...stage.dependsOn]),
      critical: stage.critical,
      timeoutMs: stage.timeoutMs,
      status: stage.status,
      startedAt: stage.startedAt,
      endedAt: stage.endedAt,
      durationMs: stage.durationMs,
      runs: stage.runs,
      degraded: stage.degraded,
      blockedBy: stage.blockedBy ? Object.freeze([...stage.blockedBy]) : null,
      error: stage.error,
    });
  }

  function buildSnapshot() {
    const stageMap = {};
    const failedCritical = [];
    const degradedStages = [];
    const skippedStages = [];

    for (const id of stageOrder) {
      const stage = stages.get(id);
      if (!stage) continue;
      stageMap[id] = buildStageSnapshot(stage);
      if (stage.status === BOOT_STAGE_STATUS.FAILED) {
        if (stage.critical) failedCritical.push(id);
        else degradedStages.push(id);
      } else if (stage.status === BOOT_STAGE_STATUS.SKIPPED) {
        skippedStages.push(id);
      }
    }

    const totalDurationMs =
      startedAt !== null && endedAt !== null ? Math.max(0, endedAt - startedAt) : null;

    return Object.freeze({
      status,
      ok: failedCritical.length === 0 && status !== BOOT_ORCHESTRATOR_STATUS.FAILED,
      degraded: degradedStages.length > 0,
      disposed,
      startedAt,
      endedAt,
      totalDurationMs,
      stageCount: stageOrder.length,
      executionOrder: Object.freeze([...executionOrder]),
      failedCritical: Object.freeze(failedCritical),
      degradedStages: Object.freeze(degradedStages),
      skippedStages: Object.freeze(skippedStages),
      stages: Object.freeze(stageMap),
    });
  }

  function validateGraph() {
    const missing = [];
    for (const id of stageOrder) {
      const stage = stages.get(id);
      for (const depId of stage.dependsOn) {
        if (!stages.has(depId)) {
          missing.push({ stageId: id, missingDependency: depId });
        }
      }
    }
    if (missing.length > 0) {
      const desc = missing.map((m) => `${m.stageId} -> ${m.missingDependency}`).join(", ");
      throw createBootError(
        "BOOT_MISSING_DEPENDENCY",
        `Missing boot stage dependency: ${desc}`,
        missing
      );
    }

    const cycle = findDependencyCycle(stages);
    if (cycle) {
      throw createBootError(
        "BOOT_DEPENDENCY_CYCLE",
        `Circular boot stage dependency detected: ${cycle.join(" -> ")}`,
        cycle
      );
    }
    return true;
  }

  function registerStage(id, { dependsOn = [], run, critical = true, timeoutMs = 0 } = {}) {
    if (disposed) {
      throw createBootError("BOOT_DISPOSED", "Cannot register stage on a disposed orchestrator");
    }
    if (runPromise !== null) {
      throw createBootError(
        "BOOT_ALREADY_STARTED",
        "Cannot register stage after boot orchestration has started"
      );
    }
    if (typeof id !== "string" || id.trim().length === 0) {
      throw new TypeError("Stage id must be a non-empty string");
    }
    if (stages.has(id)) {
      throw createBootError("BOOT_DUPLICATE_STAGE", `Boot stage "${id}" is already registered`);
    }
    if (typeof run !== "function") {
      throw new TypeError(`Boot stage "${id}" requires a run function`);
    }
    if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs < 0) {
      throw new RangeError(`Boot stage "${id}" timeoutMs must be a finite number >= 0`);
    }

    const deps = normalizeDependsOn(dependsOn);
    stages.set(id, {
      id,
      dependsOn: deps,
      run,
      critical: Boolean(critical),
      timeoutMs,
      status: BOOT_STAGE_STATUS.PENDING,
      startedAt: null,
      endedAt: null,
      durationMs: null,
      runs: 0,
      degraded: false,
      blockedBy: null,
      error: null,
    });
    stageOrder.push(id);
    return id;
  }

  function unregisterStage(id) {
    if (disposed || runPromise !== null) {
      return false;
    }
    if (!stages.has(id)) return false;
    stages.delete(id);
    const idx = stageOrder.indexOf(id);
    if (idx !== -1) stageOrder.splice(idx, 1);
    return true;
  }

  function hasStage(id) {
    return stages.has(id);
  }

  function listStages() {
    return Object.freeze([...stageOrder]);
  }

  async function executeStage(stage, context) {
    if (stage.runs > 0) {
      return;
    }
    stage.runs = 1;
    stage.status = BOOT_STAGE_STATUS.RUNNING;
    stage.startedAt = now();
    executionOrder.push(stage.id);

    const runFn = stage.run;
    const readOnlyResults = Object.freeze(Object.fromEntries(results.entries()));
    const stageCtx = Object.freeze({
      id: stage.id,
      dependsOn: Object.freeze([...stage.dependsOn]),
      critical: stage.critical,
      results: readOnlyResults,
      context: context ?? null,
      signal: abortController ? abortController.signal : null,
    });

    let timerId = null;
    try {
      const workPromise = Promise.resolve().then(() => runFn(stageCtx));
      let output;
      if (stage.timeoutMs > 0) {
        const timeoutPromise = new Promise((_, reject) => {
          timerId = setTimeout(() => {
            reject(
              createBootError(
                "BOOT_STAGE_TIMEOUT",
                `Boot stage "${stage.id}" timed out after ${stage.timeoutMs}ms`,
                { stageId: stage.id, timeoutMs: stage.timeoutMs }
              )
            );
          }, stage.timeoutMs);
          activeTimers.add(timerId);
        });
        output = await Promise.race([workPromise, timeoutPromise]);
      } else {
        output = await workPromise;
      }

      if (timerId !== null) {
        clearTimeout(timerId);
        activeTimers.delete(timerId);
      }

      stage.endedAt = now();
      stage.durationMs = Math.max(0, stage.endedAt - stage.startedAt);
      stage.status = BOOT_STAGE_STATUS.DONE;
      stage.error = null;
      if (!disposed) {
        results.set(stage.id, output);
      }
    } catch (err) {
      if (timerId !== null) {
        clearTimeout(timerId);
        activeTimers.delete(timerId);
      }
      stage.endedAt = now();
      stage.durationMs = Math.max(0, stage.endedAt - stage.startedAt);
      stage.status = BOOT_STAGE_STATUS.FAILED;
      stage.degraded = !stage.critical;
      stage.error = serializeError(err);
    }
  }

  function runAll(context = null) {
    if (finalResult !== null) {
      return Promise.resolve(finalResult);
    }
    if (runPromise !== null) {
      return runPromise;
    }
    if (disposed) {
      return Promise.reject(
        createBootError("BOOT_DISPOSED", "Cannot run a disposed boot orchestrator")
      );
    }

    // Validate DAG structure synchronously so cycles / missing deps fail fast.
    validateGraph();

    status = BOOT_ORCHESTRATOR_STATUS.RUNNING;
    startedAt = now();

    const dependents = new Map();
    const remainingDeps = new Map();
    for (const id of stageOrder) {
      dependents.set(id, []);
      remainingDeps.set(id, stages.get(id).dependsOn.length);
    }
    for (const id of stageOrder) {
      const stage = stages.get(id);
      for (const depId of stage.dependsOn) {
        dependents.get(depId).push(id);
      }
    }

    runPromise = new Promise((resolve) => {
      let pendingCount = stageOrder.length;

      function finishIfComplete() {
        if (pendingCount > 0) return;
        endedAt = now();
        let hasCriticalFailure = false;
        let hasDegraded = false;
        for (const id of stageOrder) {
          const st = stages.get(id);
          if (st.status === BOOT_STAGE_STATUS.FAILED) {
            if (st.critical) hasCriticalFailure = true;
            else hasDegraded = true;
          }
        }
        if (disposed) {
          status = BOOT_ORCHESTRATOR_STATUS.DISPOSED;
        } else if (hasCriticalFailure) {
          status = BOOT_ORCHESTRATOR_STATUS.FAILED;
        } else if (hasDegraded) {
          status = BOOT_ORCHESTRATOR_STATUS.DEGRADED;
        } else {
          status = BOOT_ORCHESTRATOR_STATUS.READY;
        }

        const snapshot = buildSnapshot();
        finalResult = Object.freeze({
          ...snapshot,
          results: Object.freeze(Object.fromEntries(results.entries())),
        });
        settleActiveRun = null;
        resolve(finalResult);
      }
      settleActiveRun = () => {
        if (settled) return;
        settled = true;
        status = BOOT_ORCHESTRATOR_STATUS.DISPOSED;
        const t = now();
        for (const stage of stages.values()) {
          if (stage.status === BOOT_STAGE_STATUS.PENDING || stage.status === BOOT_STAGE_STATUS.RUNNING) {
            stage.status = BOOT_STAGE_STATUS.SKIPPED;
            stage.endedAt = t;
            stage.durationMs = stage.startedAt !== null ? Math.max(0, t - stage.startedAt) : 0;
            stage.error = 'DISPOSED';
          }
        }
        const snapshot = buildSnapshot();
        finalResult = Object.freeze({
          ...snapshot,
          results: Object.freeze(Object.fromEntries(results.entries())),
        });
        settleActiveRun = null;
        resolve(finalResult);
      };

      function getBlockingDependencies(stage) {
        const blockers = [];
        for (const depId of stage.dependsOn) {
          const dep = stages.get(depId);
          if (
            (dep.status === BOOT_STAGE_STATUS.FAILED && dep.critical) ||
            dep.status === BOOT_STAGE_STATUS.SKIPPED
          ) {
            blockers.push(depId);
          }
        }
        return blockers;
      }

      function onStageSettled(settledId) {
        pendingCount -= 1;
        const downstreamIds = dependents.get(settledId) ?? [];
        for (const nextId of downstreamIds) {
          const nextRemaining = remainingDeps.get(nextId) - 1;
          remainingDeps.set(nextId, nextRemaining);
          if (nextRemaining === 0) {
            scheduleStage(nextId);
          }
        }
        finishIfComplete();
      }

      function scheduleStage(id) {
        const stage = stages.get(id);
        if (stage.status !== BOOT_STAGE_STATUS.PENDING) {
          return;
        }

        if (disposed) {
          stage.status = BOOT_STAGE_STATUS.SKIPPED;
          stage.blockedBy = ["disposed"];
          stage.durationMs = 0;
          onStageSettled(id);
          return;
        }

        const blockers = getBlockingDependencies(stage);
        if (blockers.length > 0) {
          stage.status = BOOT_STAGE_STATUS.SKIPPED;
          stage.blockedBy = blockers;
          stage.durationMs = 0;
          onStageSettled(id);
          return;
        }

        executeStage(stage, context).then(() => {
          onStageSettled(id);
        });
      }

      if (pendingCount === 0) {
        finishIfComplete();
        return;
      }

      // Launch all root stages concurrently.
      const roots = stageOrder.filter((id) => remainingDeps.get(id) === 0);
      for (const rootId of roots) {
        scheduleStage(rootId);
      }
    });

    return runPromise;
  }

  function getSnapshot() {
    return buildSnapshot();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    status = BOOT_ORCHESTRATOR_STATUS.DISPOSED;

    for (const timerId of activeTimers) {
      clearTimeout(timerId);
    }
    activeTimers.clear();

    if (abortController) {
      try {
        abortController.abort();
      } catch {
        // ignore abort listener errors during disposal
      }
      abortController = null;
    }

    for (const stage of stages.values()) {
      stage.run = null;
    }
    if (typeof settleActiveRun === 'function') {
      settleActiveRun();
    }
    results.clear();
  }

  return Object.freeze({
    registerStage,
    unregisterStage,
    hasStage,
    listStages,
    validate: validateGraph,
    runAll,
    getSnapshot,
    dispose,
  });
}
