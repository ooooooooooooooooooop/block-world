// Chunk commits are atomic. Budget their admission rather than interrupting
// construction halfway through updating the scene and collision indexes.
export function createStartupScheduler({pump, hasNeighborhoodInflight, currentChunkKey, frameScheduler, now = () => performance.now()}) {
  let startupChunk = null;
  let firstFrameRendered = false;
  let skippedFrames = 0;
  let disposed = false;
  return {
    beginStartup(key) {
      if (disposed) return;
      startupChunk = key ?? null;
      skippedFrames = 0;
    },
    clearStartup() {
      startupChunk = null;
    },
    markFirstFrameRendered() {
      firstFrameRendered = true;
    },
    getStartupChunk: () => startupChunk,
    getStatus: () => ({ startupChunk, firstFrameRendered, skippedFrames, disposed }),
    pump(deadline = Infinity) {
      if (disposed) return 0;
      if (frameScheduler) {
        if (startupChunk && currentChunkKey() === startupChunk && hasNeighborhoodInflight()) {
          if (!firstFrameRendered) return 0;
        } else startupChunk = null;
        return pump();
      }
      if (!startupChunk || currentChunkKey() !== startupChunk || !hasNeighborhoodInflight()) {
        startupChunk = null;
        return pump();
      }
      if (!firstFrameRendered) return 0;
      // Slow devices must still make progress when every frame uses its budget.
      if (now() >= deadline && skippedFrames < 2) {
        skippedFrames++;
        return 0;
      }
      skippedFrames = 0;
      return pump();
    },
    dispose() {
      disposed = true;
      startupChunk = null;
    },
  };
}

export function createAdaptiveStartupBudget({
  minBudgetMs = 2,
  maxBudgetMs = 12,
  desktopPhaseCapMs = 10,
  mobilePhaseCapMs = 7,
  enteringDesktopCapMs = 48,
  enteringMobileCapMs = 32,
  enteringMaxFrameMs = 120,
  idlePrefetchCapMs = 2.5,
  mobileIdlePrefetchCapMs = 1.5,
  safetyMarginMs = 2.5,
  defaultRenderMs = 5,
  defaultFrameBudgetMs = 16.6,
} = {}) {
  let generation = 0;
  let activeAuth = null;

  function authorize(targetKey = null, { phase = null, isMobile = false } = {}) {
    const token = { targetKey, phase, isMobile: Boolean(isMobile), generation: ++generation, active: true };
    activeAuth = token;
    return token;
  }

  function release(token) {
    if (!token) return false;
    if (activeAuth && activeAuth.generation === token.generation) {
      activeAuth.active = false;
      activeAuth = null;
      return true;
    }
    return false;
  }

  function isAuthorized(token, targetKey = undefined) {
    if (!token || !activeAuth || !activeAuth.active) return false;
    if (activeAuth.generation !== token.generation) return false;
    if (targetKey !== undefined && activeAuth.targetKey !== null && activeAuth.targetKey !== targetKey) return false;
    return true;
  }

  function computeBudgetMs(scheduler, {
    recentFrameMs = null,
    phase = activeAuth?.phase ?? null,
    isMobile = activeAuth?.isMobile ?? false,
    memoryPressure = false,
    documentHidden = false,
  } = {}) {
    if (phase === 'PLAYING') {
      return null;
    }
    if (phase === 'WELCOME_IDLE_PREFETCH') {
      if (memoryPressure || documentHidden) return 0;
      const cap = isMobile ? mobileIdlePrefetchCapMs : idlePrefetchCapMs;
      const frameBudget = Number.isFinite(scheduler?.frameBudgetMs) ? scheduler.frameBudgetMs : defaultFrameBudgetMs;
      if (Number.isFinite(recentFrameMs) && recentFrameMs > frameBudget) {
        return Math.max(0.5, cap - (recentFrameMs - frameBudget) * 0.5);
      }
      return cap;
    }
    if (phase === 'ENTERING') {
      if (documentHidden) return minBudgetMs;
      const conservativeCap = Math.min(maxBudgetMs, isMobile ? mobilePhaseCapMs : desktopPhaseCapMs);
      if (memoryPressure) {
        return Math.max(minBudgetMs, conservativeCap);
      }
      const enteringCap = Math.max(
        conservativeCap,
        isMobile ? enteringMobileCapMs : enteringDesktopCapMs,
      );
      if (Number.isFinite(recentFrameMs) && recentFrameMs > enteringMaxFrameMs) {
        return Math.max(minBudgetMs, Math.min(enteringCap, enteringCap * 0.5));
      }
      return Math.max(minBudgetMs, enteringCap);
    }
    const frameBudget = Number.isFinite(scheduler?.frameBudgetMs) ? scheduler.frameBudgetMs : defaultFrameBudgetMs;
    const renderReserve = Number.isFinite(scheduler?.reserveRenderMs?.()) ? scheduler.reserveRenderMs() : defaultRenderMs;
    let available = frameBudget - renderReserve - safetyMarginMs;
    if (Number.isFinite(recentFrameMs) && recentFrameMs > frameBudget) {
      if (recentFrameMs >= frameBudget * 2) {
        available = minBudgetMs;
      } else {
        available -= Math.min(Math.max(0, available - minBudgetMs), recentFrameMs - frameBudget);
      }
    }
    let effectiveMax = maxBudgetMs;
    if (phase === 'WELCOME_REVEALING') {
      effectiveMax = Math.min(maxBudgetMs, isMobile ? mobilePhaseCapMs : desktopPhaseCapMs);
    }
    return Math.max(minBudgetMs, Math.min(effectiveMax, available));
  }

  return {
    authorize,
    release,
    isAuthorized,
    computeBudgetMs,
    get active() { return Boolean(activeAuth?.active); },
    get generation() { return generation; },
    get targetKey() { return activeAuth?.targetKey ?? null; },
    get phase() { return activeAuth?.phase ?? null; },
  };
}

function detectCompactMobileViewport() {
  if (typeof globalThis.matchMedia !== 'function') return false;
  const coarse = Boolean(globalThis.matchMedia('(pointer: coarse)')?.matches);
  if (!coarse) return false;
  const shortSide = Math.min(globalThis.innerWidth || 0, globalThis.innerHeight || 0);
  return shortSide === 0 || shortSide <= 1024;
}

export async function driveStartupFrames(ready, {
  scheduler,
  requestFrame,
  cancelFrame,
  targetKey = null,
  budgetController = null,
  phase = null,
  isMobile = null,
  documentHidden = null,
  memoryPressure = null,
  paintIntervalMs = 120,
  signal = null,
  contextLost = false,
  fallbackDelayMs = 28,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = id => clearTimeout(id),
  now = () => (typeof performance?.now === 'function' ? performance.now() : Date.now()),
}) {
  const isSpawnEntry = targetKey === 'spawn' && budgetController == null;
  const effectivePhase = phase ?? (isSpawnEntry ? 'ENTERING' : null);
  const effectiveIsMobile = isMobile != null
    ? Boolean(isMobile)
    : (isSpawnEntry ? detectCompactMobileViewport() : false);
  const controller = budgetController ?? createAdaptiveStartupBudget();
  const token = effectivePhase
    ? controller.authorize(targetKey, { phase: effectivePhase, isMobile: effectiveIsMobile })
    : controller.authorize(targetKey);
  let frame = null;
  let timer = null;
  let idleFrames = 0;
  let lastTimestamp = null;
  let lastDrainMs = 0;
  let lastPaintAt = now();
  let advanceCount = 0;
  let cancelled = false;
  let done = false;
  let rejectScheduleError;
  const scheduleErrorPromise = new Promise((_, reject) => {
    rejectScheduleError = reject;
  });
  const readHidden = () => {
    if (typeof documentHidden === 'function') return Boolean(documentHidden());
    if (documentHidden != null) return Boolean(documentHidden);
    return typeof document !== 'undefined' && Boolean(document.hidden);
  };
  const readMemoryPressure = () => {
    if (typeof memoryPressure === 'function') return Boolean(memoryPressure());
    if (memoryPressure != null) return Boolean(memoryPressure);
    return Boolean(scheduler?.degradation?.memoryPressure);
  };
  function cancelScheduled() {
    if (frame != null) {
      const id = frame;
      frame = null;
      cancelFrame(id);
    }
    if (timer != null) {
      const id = timer;
      timer = null;
      clearTimer(id);
    }
  }
  function scheduleNext(fastContinue = false) {
    if (cancelled || !controller.isAuthorized(token, targetKey)) return;
    let fired = false;
    const run = (timestamp, viaFrame = false) => {
      if (fired) return;
      fired = true;
      cancelScheduled();
      if (viaFrame) lastPaintAt = now();
      advance(Number.isFinite(timestamp) ? timestamp : now());
    };
    if (fastContinue) {
      timer = setTimer(() => run(now(), false), 0);
      return;
    }
    if (Number.isFinite(fallbackDelayMs) && fallbackDelayMs >= 0) {
      timer = setTimer(() => run(now(), false), fallbackDelayMs);
    }
    frame = requestFrame(ts => run(ts, true));
  }
  const onAbort = () => {
    cancelled = true;
    controller.release(token);
    cancelScheduled();
  };
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  if (contextLost) {
    controller.release(token);
  }
  function advance(timestamp) {
    if (done || cancelled || !controller.isAuthorized(token, targetKey)) return;
    try {
      const intervalMs = lastTimestamp != null && Number.isFinite(timestamp) ? Math.max(0, timestamp - lastTimestamp) : null;
      const recentFrameMs = intervalMs != null || lastDrainMs > 0 ? Math.max(intervalMs ?? 0, lastDrainMs) : null;
      lastTimestamp = timestamp;
      advanceCount += 1;
      scheduler.beginFrame(timestamp);
      const hidden = readHidden();
      const memPressure = readMemoryPressure();
      const activePhase = effectivePhase ?? controller.phase;
      const budgetMs = controller.computeBudgetMs(scheduler, {
        recentFrameMs,
        phase: activePhase,
        isMobile: effectiveIsMobile,
        memoryPressure: memPressure,
        documentHidden: hidden,
      });
      const forceUrgent = activePhase === 'ENTERING' ? (!hidden && !memPressure) : idleFrames >= 1;
      const drainStart = now();
      const slices = budgetMs === 0 ? 0 : scheduler.drainBudget('chunks', { forceUrgent, budgetMs });
      lastDrainMs = Math.max(0, now() - drainStart);
      idleFrames = slices > 0 ? 0 : idleFrames + 1;
      if (done || cancelled || !controller.isAuthorized(token, targetKey)) return;
      const allowFastContinue = Boolean(
        activePhase === 'ENTERING'
        && advanceCount >= 1
        && slices > 0
        && !hidden
        && !memPressure
        && Number.isFinite(paintIntervalMs)
        && (now() - lastPaintAt) < paintIntervalMs
      );
      scheduleNext(allowFastContinue);
    } catch (error) {
      cancelled = true;
      cancelScheduled();
      rejectScheduleError(error);
    }
  }
  try {
    if (!cancelled && controller.isAuthorized(token, targetKey)) {
      scheduleNext(false);
    }
    return await Promise.race([ready, scheduleErrorPromise]);
  } finally {
    done = true;
    cancelled = true;
    controller.release(token);
    cancelScheduled();
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

// All stages use the navigation performance time origin. Record each one once.
export function createStartupStages({clock=performance, idle=callback=>
  globalThis.requestIdleCallback ? globalThis.requestIdleCallback(callback,{timeout:1200}) : setTimeout(callback,40)}={}) {
  const stages=new Set(), stageOrder=[], stageTimestamps={}, queue=new Map();
  const completed=new Set(), failed=new Set(), listeners=new Set();
  let stable=false, scheduled=false, running=false, activeKey=null;
  const readNow = () => (typeof clock?.now === 'function' ? clock.now() : (typeof performance?.now === 'function' ? performance.now() : Date.now()));
  function getProgress() {
    return {
      stages: [...stageOrder],
      stageTimestamps: { ...stageTimestamps },
      currentStage: stageOrder.length ? stageOrder[stageOrder.length - 1] : null,
      warmupAllowed: stable,
      activeKey,
      queuedKeys: [...queue.keys()],
      completedKeys: [...completed],
      failedKeys: [...failed],
      queuedCount: queue.size,
      completedCount: completed.size,
      failedCount: failed.size,
    };
  }
  function notify() {
    if (!listeners.size) return;
    const snapshot = getProgress();
    for (const listener of [...listeners]) {
      try { listener(snapshot); } catch {}
    }
  }
  function mark(stage) {
    if(stages.has(stage))return;
    stages.add(stage);
    stageOrder.push(stage);
    stageTimestamps[stage] = readNow();
    clock.mark('city-'+stage);
    notify();
  }
  function pump(){
    if(!stable || scheduled || running || !queue.size)return;
    scheduled=true;
    idle(async ()=>{
      scheduled=false;
      if(!queue.size)return;
      const [key,load]=queue.entries().next().value;
      queue.delete(key);running=true;activeKey=key;
      notify();
      try{
        await load();
        failed.delete(key);
        completed.add(key);
      }catch(error){
        failed.add(key);
        console.warn('Optional catalog unavailable',key,error);
      }finally{
        running=false;activeKey=null;
        notify();
        pump();
      }
    });
  }
  return {mark,has:stage=>stages.has(stage),
    getProgress,
    subscribe(listener){
      if(typeof listener!=='function')return ()=>{};
      listeners.add(listener);
      return ()=>listeners.delete(listener);
    },
    enqueue(key,load){
      if(activeKey===key || completed.has(key))return;
      queue.set(key,load);
      notify();
      pump();
    },
    prioritize(keys){
      const first=keys.filter(key=>queue.has(key)).map(key=>[key,queue.get(key)]);
      const rest=[...queue];queue.clear();
      for(const [key,load] of [...first,...rest])queue.set(key,load);
    },
    allowWarmup(){
      if(!stable){stable=true;notify();}
      pump();
    }
  };
}
