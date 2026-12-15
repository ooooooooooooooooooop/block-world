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
    const slices = scheduler.drainBudget('chunks', { forceUrgent: idleFrames >= 1 });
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
