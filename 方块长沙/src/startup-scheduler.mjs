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

export async function driveStartupFrames(ready, { scheduler, requestFrame, cancelFrame }) {
  let frame;
  let idleFrames = 0;
  function advance(timestamp) {
    scheduler.beginFrame(timestamp);
    const slices = scheduler.drainBudget('chunks', { forceUrgent: idleFrames >= 1, budgetMs: 12 });
    idleFrames = slices > 0 ? 0 : idleFrames + 1;
    frame = requestFrame(advance);
  }
  frame = requestFrame(advance);
  try {
    return await ready;
  } finally {
    cancelFrame(frame);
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
