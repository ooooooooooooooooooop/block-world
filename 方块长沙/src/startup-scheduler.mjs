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
  safetyMarginMs = 2.5,
  defaultRenderMs = 5,
  defaultFrameBudgetMs = 16.6,
} = {}) {
  let generation = 0;
  let activeAuth = null;

  function authorize(targetKey = null) {
    const token = { targetKey, generation: ++generation, active: true };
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

  function computeBudgetMs(scheduler, { recentFrameMs = null } = {}) {
    const frameBudget = Number.isFinite(scheduler?.frameBudgetMs) ? scheduler.frameBudgetMs : defaultFrameBudgetMs;
    const renderReserve = Number.isFinite(scheduler?.reserveRenderMs?.()) ? scheduler.reserveRenderMs() : defaultRenderMs;
    let available = frameBudget - renderReserve - safetyMarginMs;
    if (Number.isFinite(recentFrameMs) && recentFrameMs > frameBudget) {
      available -= Math.min(available - minBudgetMs, recentFrameMs - frameBudget);
    }
    return Math.max(minBudgetMs, Math.min(maxBudgetMs, available));
  }

  return {
    authorize,
    release,
    isAuthorized,
    computeBudgetMs,
    get active() { return Boolean(activeAuth?.active); },
    get generation() { return generation; },
    get targetKey() { return activeAuth?.targetKey ?? null; },
  };
}

export async function driveStartupFrames(ready, { scheduler, requestFrame, cancelFrame, targetKey = null, budgetController = null, signal = null, contextLost = false }) {
  const controller = budgetController ?? createAdaptiveStartupBudget();
  const token = controller.authorize(targetKey);
  let frame = null;
  let idleFrames = 0;
  let lastTimestamp = null;
  let cancelled = false;
  const onAbort = () => {
    cancelled = true;
    controller.release(token);
    if (frame != null) cancelFrame(frame);
  };
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  if (contextLost) {
    controller.release(token);
  }
  function advance(timestamp) {
    if (cancelled || !controller.isAuthorized(token, targetKey)) return;
    const recentFrameMs = lastTimestamp != null && Number.isFinite(timestamp) ? Math.max(0, timestamp - lastTimestamp) : null;
    lastTimestamp = timestamp;
    scheduler.beginFrame(timestamp);
    const budgetMs = controller.computeBudgetMs(scheduler, { recentFrameMs });
    const slices = scheduler.drainBudget('chunks', { forceUrgent: idleFrames >= 1, budgetMs });
    idleFrames = slices > 0 ? 0 : idleFrames + 1;
    if (cancelled || !controller.isAuthorized(token, targetKey)) return;
    frame = requestFrame(advance);
  }
  if (!cancelled && controller.isAuthorized(token, targetKey)) {
    frame = requestFrame(advance);
  }
  try {
    return await ready;
  } finally {
    cancelled = true;
    controller.release(token);
    if (frame != null) cancelFrame(frame);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

// All stages use the navigation performance time origin. Record each one once.
export function createStartupStages({clock=performance, idle=callback=>
  globalThis.requestIdleCallback ? globalThis.requestIdleCallback(callback,{timeout:1200}) : setTimeout(callback,40)}={}) {
  const stages=new Set(), queue=new Map();
  let stable=false, scheduled=false, running=false;
  function mark(stage) {
    if(stages.has(stage))return;
    stages.add(stage);
    clock.mark('city-'+stage);
  }
  function pump(){
    if(!stable || scheduled || running || !queue.size)return;
    scheduled=true;
    idle(async ()=>{
      scheduled=false;
      const [key,load]=queue.entries().next().value;
      queue.delete(key);running=true;
      try{await load();}catch(error){console.warn('Optional catalog unavailable',key,error);}
      finally{running=false;pump();}
    });
  }
  return {mark,has:stage=>stages.has(stage),
    enqueue(key,load){queue.set(key,load);pump();},
    prioritize(keys){
      const first=keys.filter(key=>queue.has(key)).map(key=>[key,queue.get(key)]);
      const rest=[...queue];queue.clear();
      for(const [key,load] of [...first,...rest])queue.set(key,load);
    },
    allowWarmup(){stable=true;pump();}
  };
}
