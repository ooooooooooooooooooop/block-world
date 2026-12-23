/**
 * Welcome entry queue and cover reveal gate (L5 app layer).
 *
 * Guarantees:
 * - First click during preload immediately enters queued state with user-visible
 *   feedback ("已收到，准备好后自动进入") instead of being silently dropped.
 * - Concurrent/repeated clicks coalesce into a single start request.
 * - Failed loads or start rejections reset to a retryable state.
 * - Late ready()/fail() signals after dispose() are ignored.
 * - Preload completion is separated from cover reveal readiness: reveal requires
 *   spawn chunks, landmark (or fallback), shaders, valid canvas dimensions, and
 *   at least two genuinely presented render frames with no context loss.
 *
 * Headless-safe: zero DOM globals, zero PointLight.
 */

export const WELCOME_QUEUED_MESSAGE = '已收到，准备好后自动进入';

export const WELCOME_ENTRY_PHASE = Object.freeze({
  IDLE: 'idle',
  QUEUED: 'queued',
  READY: 'ready',
  STARTING: 'starting',
  FAILED: 'failed',
  DISPOSED: 'disposed',
});

export function createWelcomeEntry({ start, onState } = {}) {
  if (typeof start !== 'function') {
    throw new TypeError('createWelcomeEntry requires a start function');
  }
  const emit = typeof onState === 'function' ? onState : () => {};

  let phase = WELCOME_ENTRY_PHASE.IDLE;
  let isReady = false;
  let queued = false;
  let starting = false;
  let disposed = false;
  let error = null;
  let message = '';
  let queuedPayload = undefined;
  let requestCount = 0;
  let startCount = 0;
  let activeRunId = 0;

  function snapshot() {
    return Object.freeze({
      phase,
      ready: isReady,
      queued,
      starting,
      disposed,
      error,
      message,
      requestCount,
      startCount,
    });
  }

  function notify() {
    emit(snapshot());
  }

  function launch(payload) {
    if (disposed || starting) return false;
    queued = false;
    queuedPayload = undefined;
    starting = true;
    error = null;
    message = '';
    phase = WELCOME_ENTRY_PHASE.STARTING;
    startCount += 1;
    const runId = ++activeRunId;
    notify();

    let result;
    try {
      result = start(payload);
    } catch (err) {
      if (!disposed && runId === activeRunId) {
        starting = false;
        isReady = false;
        error = err ?? new Error('Welcome start failed');
        message = error instanceof Error ? error.message : String(error);
        phase = WELCOME_ENTRY_PHASE.FAILED;
        notify();
      }
      return false;
    }

    if (result && typeof result.then === 'function') {
      result.then(
        () => {
          if (disposed || runId !== activeRunId) return;
          starting = false;
          notify();
        },
        (err) => {
          if (disposed || runId !== activeRunId) return;
          starting = false;
          isReady = false;
          error = err ?? new Error('Welcome start failed');
          message = error instanceof Error ? error.message : String(error);
          phase = WELCOME_ENTRY_PHASE.FAILED;
          notify();
        }
      );
    }
    return true;
  }

  function request(payload) {
    if (disposed) return false;
    requestCount += 1;

    if (starting) {
      return true;
    }

    if (isReady) {
      return launch(payload);
    }

    // Preload is still running (or previous attempt failed): queue this click
    // immediately so it is never silently swallowed.
    if (!queued) {
      queued = true;
      queuedPayload = payload;
      error = null;
      message = WELCOME_QUEUED_MESSAGE;
      phase = WELCOME_ENTRY_PHASE.QUEUED;
      notify();
    } else if (payload !== undefined) {
      queuedPayload = payload;
    }
    return true;
  }

  function ready() {
    if (disposed) return false;
    isReady = true;
    error = null;
    if (queued && !starting) {
      const payload = queuedPayload;
      return launch(payload);
    }
    if (!starting) {
      phase = WELCOME_ENTRY_PHASE.READY;
      message = '';
      notify();
    }
    return true;
  }

  function fail(err) {
    if (disposed) return false;
    activeRunId += 1;
    isReady = false;
    queued = false;
    starting = false;
    queuedPayload = undefined;
    error = err ?? new Error('Welcome preload failed');
    message = error instanceof Error ? error.message : String(error);
    phase = WELCOME_ENTRY_PHASE.FAILED;
    notify();
    return true;
  }

  function dispose() {
    if (disposed) return false;
    disposed = true;
    activeRunId += 1;
    queued = false;
    starting = false;
    queuedPayload = undefined;
    message = '';
    phase = WELCOME_ENTRY_PHASE.DISPOSED;
    notify();
    return true;
  }

  return Object.freeze({
    request,
    ready,
    fail,
    dispose,
    getState: snapshot,
  });
}

export function createWelcomeRevealGate({ requiredPresentedFrames = 2 } = {}) {
  const minFrames = Math.max(1, Math.floor(Number(requiredPresentedFrames) || 2));
  let spawnChunksReady = false;
  let landmarkReady = false;
  let shadersReady = false;
  let canvasWidth = 0;
  let canvasHeight = 0;
  let contextLost = false;
  let presentedFrames = 0;
  let revealed = false;

  function hasValidSize() {
    return (
      Number.isFinite(canvasWidth) &&
      Number.isFinite(canvasHeight) &&
      canvasWidth > 0 &&
      canvasHeight > 0
    );
  }

  function prerequisitesMet() {
    return spawnChunksReady && landmarkReady && shadersReady && hasValidSize() && !contextLost;
  }

  function resetFrames() {
    presentedFrames = 0;
    revealed = false;
  }

  function update(patch = {}) {
    if (patch.spawnChunksReady !== undefined) spawnChunksReady = Boolean(patch.spawnChunksReady);
    if (patch.landmarkReady !== undefined) landmarkReady = Boolean(patch.landmarkReady);
    if (patch.shadersReady !== undefined) shadersReady = Boolean(patch.shadersReady);
    if (patch.width !== undefined) canvasWidth = Number(patch.width) || 0;
    if (patch.height !== undefined) canvasHeight = Number(patch.height) || 0;
    if (patch.contextLost !== undefined) contextLost = Boolean(patch.contextLost);

    if (!prerequisitesMet()) {
      resetFrames();
    }
    return getState();
  }

  function recordPresentedFrame() {
    if (!prerequisitesMet()) {
      resetFrames();
      return getState();
    }
    presentedFrames += 1;
    if (presentedFrames >= minFrames) {
      revealed = true;
    }
    return getState();
  }

  function getState() {
    return Object.freeze({
      spawnChunksReady,
      landmarkReady,
      shadersReady,
      validSize: hasValidSize(),
      contextLost,
      presentedFrames,
      requiredPresentedFrames: minFrames,
      canReveal: prerequisitesMet() && revealed,
    });
  }

  return Object.freeze({
    update,
    recordPresentedFrame,
    reset: resetFrames,
    getState,
  });
}
