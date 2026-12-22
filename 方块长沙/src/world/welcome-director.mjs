/**
 * Pure welcome-director state machine.
 *
 * Centralizes welcome chunk targets, generation-based anti-race guards,
 * read-only readiness snapshots, and safe chunk streaming plans without
 * any DOM, Three.js, or global mutable state dependencies.
 */

export const VALID_MODES = Object.freeze(['welcome', 'playing']);

export const VALID_CHUNK_PRIORITIES = Object.freeze([
  'underfoot',
  'explicit',
  'near',
  'visible',
  'prefetch',
]);

export const MAX_WELCOME_BURST_BUDGET_MS = 6;
export const DEFAULT_WELCOME_BURST_BUDGET_MS = 6;
export const DEFAULT_MOBILE_WELCOME_BURST_BUDGET_MS = 5;

export const WELCOME_DIRECTOR_DEFAULTS = Object.freeze({
  requiredChunk: '-4_1',
  mobileSkylineChunk: '-4_0',
  extraChunks: Object.freeze(['-4_1', '-4_0', '-5_1']),
  welcomeBurstBudgetMs: DEFAULT_WELCOME_BURST_BUDGET_MS,
  mobileWelcomeBurstBudgetMs: DEFAULT_MOBILE_WELCOME_BURST_BUDGET_MS,
  playingBurstBudgetMs: null,
});

const VALID_MODE_SET = new Set(VALID_MODES);
const VALID_PRIORITY_SET = new Set(VALID_CHUNK_PRIORITIES);

const READY_STATES = new Set(['ready', 'loaded', 'published', 'complete']);
const FAILED_STATES = new Set(['failed', 'error', 'aborted']);

export function resolveWelcomePortraitFraming({
  viewportWidth = 1280,
  viewportHeight = 800,
  dpr = 1,
  isMobile = false,
  requiredReady = false,
  skylineReady = false,
} = {}) {
  const width = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1280;
  const height = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;
  const aspect = width / height;
  const isPortrait = height > width;
  const isNarrow = width <= 420;
  const isShortViewport = height <= 640;

  // Widen vertical FOV on portrait mobile viewports so Du Fu Pavilion and Xiangjiang river stay framed cleanly.
  let fovDeg = 62;
  if (isPortrait) {
    const portraitRatio = Math.min(2.4, Math.max(1.0, height / width));
    fovDeg = Math.round(Math.min(74, Math.max(66, 62 + (portraitRatio - 1) * 8.5)));
  } else if (isShortViewport) {
    fovDeg = 66;
  }

  // Lift camera lookAt slightly on portrait so lower HUD / CTA controls do not obscure the riverfront focal point.
  const lookAtElevationBias = isPortrait ? 0.14 : (isShortViewport ? 0.08 : 0.04);
  const riverHorizonRatio = isPortrait ? 0.44 : 0.50;
  const canvasPixelRatio = Math.min(2, Math.max(1, Number.isFinite(dpr) ? dpr : 1));
  const canRevealLiveScene = Boolean(requiredReady);
  // Never reveal an empty canvas backdrop before the required riverfront chunk is ready.
  const backdropMode = canRevealLiveScene ? 'live-river' : 'static-river-frame';

  return Object.freeze({
    width,
    height,
    aspect,
    isPortrait,
    isNarrow,
    isShortViewport,
    fovDeg,
    lookAtElevationBias,
    riverHorizonRatio,
    canvasPixelRatio,
    canRevealLiveScene,
    skylineReady: Boolean(skylineReady),
    backdropMode,
    allowEmptyBackdrop: false,
  });
}

function assertValidMode(mode) {
  if (!VALID_MODE_SET.has(mode)) {
    throw new RangeError(`Invalid welcome director mode: ${String(mode)}`);
  }
}

function assertValidPriority(priority) {
  if (!VALID_PRIORITY_SET.has(priority)) {
    throw new RangeError(`Invalid chunk priority: ${String(priority)}`);
  }
  return priority;
}

function assertSafeWelcomeBudget(budgetMs) {
  if (
    typeof budgetMs !== 'number'
    || !Number.isFinite(budgetMs)
    || budgetMs <= 0
    || budgetMs > MAX_WELCOME_BURST_BUDGET_MS
  ) {
    throw new RangeError(
      `welcomeBurstBudgetMs must be a finite number in (0, ${MAX_WELCOME_BURST_BUDGET_MS}], received: ${String(budgetMs)}`,
    );
  }
  return budgetMs;
}

function normalizeChunkKeyList(keys) {
  const out = [];
  const seen = new Set();
  for (const key of keys) {
    if (typeof key !== 'string' || key.length === 0 || seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

function buildAvailabilitySet(availableChunks) {
  if (!availableChunks) return null;
  if (availableChunks instanceof Set) return new Set(availableChunks);
  if (Array.isArray(availableChunks)) return new Set(availableChunks);
  if (typeof availableChunks === 'object') {
    return new Set(Object.keys(availableChunks).filter(key => Boolean(availableChunks[key])));
  }
  return null;
}

function filterAvailable(keys, availabilitySet) {
  if (!availabilitySet) return keys;
  return keys.filter(key => availabilitySet.has(key));
}

function readChunkStateEntry(chunkStateMap, key) {
  if (!chunkStateMap) return undefined;
  if (chunkStateMap instanceof Map) return chunkStateMap.get(key);
  if (typeof chunkStateMap === 'object') return chunkStateMap[key];
  return undefined;
}

function hasLoadedKey(loadedKeys, key) {
  if (!loadedKeys) return false;
  if (loadedKeys instanceof Map || loadedKeys instanceof Set) return loadedKeys.has(key);
  if (Array.isArray(loadedKeys)) return loadedKeys.includes(key);
  if (typeof loadedKeys === 'object') return Boolean(loadedKeys[key]);
  return false;
}

function classifyChunkStatus(rawState) {
  if (typeof rawState === 'string') {
    const normalized = rawState.trim().toLowerCase();
    if (READY_STATES.has(normalized)) return 'ready';
    if (FAILED_STATES.has(normalized)) return 'failed';
    return 'pending';
  }
  if (rawState && typeof rawState === 'object') {
    if (rawState.failed === true) return 'failed';
    if (typeof rawState.status === 'string') return classifyChunkStatus(rawState.status);
    if (typeof rawState.state === 'string') return classifyChunkStatus(rawState.state);
    if (rawState.loaded === true || rawState.ready === true) return 'ready';
  }
  return 'pending';
}

export function createWelcomeDirector(options = {}) {
  const initialMode = options.initialMode ?? 'welcome';
  assertValidMode(initialMode);

  const defaultIsMobile = Boolean(options.isMobile);
  const requiredChunk = typeof options.requiredChunk === 'string' && options.requiredChunk.length > 0
    ? options.requiredChunk
    : WELCOME_DIRECTOR_DEFAULTS.requiredChunk;

  const rawExtraChunks = Array.isArray(options.extraChunks) && options.extraChunks.length > 0
    ? options.extraChunks
    : WELCOME_DIRECTOR_DEFAULTS.extraChunks;
  const configuredExtraChunks = normalizeChunkKeyList([requiredChunk, ...rawExtraChunks]);

  const rawPostReveal = Array.isArray(options.postRevealChunks)
    ? options.postRevealChunks
    : [options.mobileSkylineChunk ?? WELCOME_DIRECTOR_DEFAULTS.mobileSkylineChunk];
  const configuredPostRevealChunks = normalizeChunkKeyList(rawPostReveal)
    .filter(key => key !== requiredChunk);

  const availabilitySet = buildAvailabilitySet(options.availableChunks);
  const requiredChunks = Object.freeze(filterAvailable([requiredChunk], availabilitySet));
  const desktopTargetChunks = Object.freeze(filterAvailable(configuredExtraChunks, availabilitySet));
  const mobileTargetChunks = Object.freeze(filterAvailable([requiredChunk], availabilitySet));
  const mobilePostRevealChunks = Object.freeze(filterAvailable(configuredPostRevealChunks, availabilitySet));
  const emptyList = Object.freeze([]);

  const welcomeBurstBudgetMs = assertSafeWelcomeBudget(
    options.welcomeBurstBudgetMs ?? WELCOME_DIRECTOR_DEFAULTS.welcomeBurstBudgetMs,
  );
  const mobileWelcomeBurstBudgetMs = assertSafeWelcomeBudget(
    options.mobileWelcomeBurstBudgetMs
      ?? (options.welcomeBurstBudgetMs !== undefined
        ? Math.min(welcomeBurstBudgetMs, DEFAULT_MOBILE_WELCOME_BURST_BUDGET_MS)
        : WELCOME_DIRECTOR_DEFAULTS.mobileWelcomeBurstBudgetMs),
  );
  const playingBurstBudgetMs = options.playingBurstBudgetMs === undefined
    ? WELCOME_DIRECTOR_DEFAULTS.playingBurstBudgetMs
    : options.playingBurstBudgetMs;

  if (
    playingBurstBudgetMs !== null
    && (typeof playingBurstBudgetMs !== 'number' || !Number.isFinite(playingBurstBudgetMs) || playingBurstBudgetMs <= 0)
  ) {
    throw new RangeError(`playingBurstBudgetMs must be null or a positive finite number, received: ${String(playingBurstBudgetMs)}`);
  }

  let mode = initialMode;
  let generation = 0;
  let readyChunkKeys = new Set();

  function resolveTargetChunks(currentMode) {
    if (currentMode !== 'welcome') return emptyList;
    return defaultIsMobile ? mobileTargetChunks : desktopTargetChunks;
  }

  function resolvePostRevealChunks(currentMode) {
    if (currentMode !== 'welcome') return emptyList;
    return defaultIsMobile ? mobilePostRevealChunks : emptyList;
  }

  function buildInitialSnapshot(currentMode, currentGeneration) {
    const targetChunks = resolveTargetChunks(currentMode);
    const postRevealChunks = resolvePostRevealChunks(currentMode);
    const activeRequiredCount = currentMode === 'welcome' ? requiredChunks.length : 0;

    return Object.freeze({
      mode: currentMode,
      requiredReady: false,
      neighborhoodReady: false,
      canRevealLiveScene: false,
      pendingRequired: activeRequiredCount,
      failedRequired: emptyList,
      generation: currentGeneration,
      targetChunks,
      postRevealChunks,
    });
  }

  let snapshot = buildInitialSnapshot(mode, generation);

  function getReadinessSnapshot() {
    return snapshot;
  }

  function setMode(nextMode) {
    assertValidMode(nextMode);
    if (nextMode === mode) {
      return snapshot;
    }
    mode = nextMode;
    generation += 1;
    readyChunkKeys = new Set();
    snapshot = buildInitialSnapshot(mode, generation);
    return snapshot;
  }

  function reportChunkStates(chunkStateMap, reportGeneration) {
    if (
      typeof reportGeneration !== 'number'
      || !Number.isInteger(reportGeneration)
      || reportGeneration !== generation
    ) {
      return snapshot;
    }

    if (mode !== 'welcome') {
      snapshot = buildInitialSnapshot(mode, generation);
      return snapshot;
    }

    const targetChunks = resolveTargetChunks(mode);
    const postRevealChunks = resolvePostRevealChunks(mode);

    const failedRequiredList = [];
    let pendingRequiredCount = 0;
    let readyRequiredCount = 0;
    const nextReadyKeys = new Set();

    for (const key of requiredChunks) {
      const status = classifyChunkStatus(readChunkStateEntry(chunkStateMap, key));
      if (status === 'ready') {
        readyRequiredCount += 1;
        nextReadyKeys.add(key);
      } else if (status === 'failed') {
        failedRequiredList.push(key);
      } else {
        pendingRequiredCount += 1;
      }
    }

    for (const key of targetChunks) {
      if (classifyChunkStatus(readChunkStateEntry(chunkStateMap, key)) === 'ready') {
        nextReadyKeys.add(key);
      }
    }
    for (const key of postRevealChunks) {
      if (classifyChunkStatus(readChunkStateEntry(chunkStateMap, key)) === 'ready') {
        nextReadyKeys.add(key);
      }
    }
    readyChunkKeys = nextReadyKeys;

    const requiredReady = requiredChunks.length > 0
      && readyRequiredCount === requiredChunks.length
      && failedRequiredList.length === 0;

    const neighborhoodReady = targetChunks.length > 0
      && targetChunks.every(key => classifyChunkStatus(readChunkStateEntry(chunkStateMap, key)) === 'ready');

    snapshot = Object.freeze({
      mode,
      requiredReady,
      neighborhoodReady,
      canRevealLiveScene: requiredReady,
      pendingRequired: pendingRequiredCount,
      failedRequired: Object.freeze(failedRequiredList),
      generation,
      targetChunks,
      postRevealChunks,
    });

    return snapshot;
  }

  function getChunkPlan(planOptions = {}) {
    if (mode !== 'welcome') {
      return Object.freeze({
        keepKeys: emptyList,
        priorityByKey: Object.freeze({}),
        burstBudgetMs: playingBurstBudgetMs,
      });
    }

    const isMobile = typeof planOptions.isMobile === 'boolean'
      ? planOptions.isMobile
      : defaultIsMobile;
    const requiredReady = typeof planOptions.requiredReady === 'boolean'
      ? planOptions.requiredReady
      : snapshot.requiredReady;
    const lowMemory = Boolean(planOptions.lowMemory);

    const keepKeys = [];
    const priorityByKey = {};

    const addKey = (key, priority) => {
      assertValidPriority(priority);
      if (Object.prototype.hasOwnProperty.call(priorityByKey, key)) return;
      keepKeys.push(key);
      priorityByKey[key] = priority;
    };

    for (const key of requiredChunks) {
      addKey(key, 'underfoot');
    }

    if (isMobile) {
      if (requiredReady && !lowMemory) {
        for (const key of mobilePostRevealChunks) {
          addKey(key, 'explicit');
        }
      }
    } else if (!lowMemory) {
      for (const key of desktopTargetChunks) {
        if (key !== requiredChunk) {
          addKey(key, 'explicit');
        }
      }
    }

    let hasPendingTarget;
    if (typeof planOptions.allTargetsReady === 'boolean') {
      hasPendingTarget = !planOptions.allTargetsReady;
    } else if (planOptions.loadedKeys !== undefined) {
      hasPendingTarget = keepKeys.some(key => !hasLoadedKey(planOptions.loadedKeys, key));
    } else {
      hasPendingTarget = keepKeys.some(key => !readyChunkKeys.has(key));
    }

    const burstBudgetMs = hasPendingTarget
      ? (isMobile ? mobileWelcomeBurstBudgetMs : welcomeBurstBudgetMs)
      : null;

    return Object.freeze({
      keepKeys: Object.freeze(keepKeys),
      priorityByKey: Object.freeze(priorityByKey),
      burstBudgetMs,
    });
  }

  return Object.freeze({
    getReadinessSnapshot,
    setMode,
    getChunkPlan,
    reportChunkStates,
  });
}

export const BOOT_PHASES = Object.freeze({
  BOOTING: 'BOOTING',
  WELCOME_REVEALING: 'WELCOME_REVEALING',
  WELCOME_IDLE_PREFETCH: 'WELCOME_IDLE_PREFETCH',
  ENTERING: 'ENTERING',
  PLAYING: 'PLAYING',
});

export function createBootPrefetchStateMachine({
  spawnChunkKey = '-3_0',
  welcomeChunkKey = WELCOME_DIRECTOR_DEFAULTS.requiredChunk,
  desktopBurstMs = 10,
  mobileBurstMs = 7,
  idlePrefetchBudgetMs = 2.5,
  mobileIdlePrefetchBudgetMs = 1.5,
  minBudgetMs = 2,
  frameBudgetMs = 16.6,
  isMobile = false,
} = {}) {
  const safeDesktopBurstMs = Math.min(10, Math.max(minBudgetMs, Number.isFinite(desktopBurstMs) ? desktopBurstMs : 10));
  const safeMobileBurstMs = Math.min(7, Math.max(minBudgetMs, Number.isFinite(mobileBurstMs) ? mobileBurstMs : 7));
  const safeDesktopIdleMs = Math.max(0.5, Math.min(3, Number.isFinite(idlePrefetchBudgetMs) ? idlePrefetchBudgetMs : 2.5));
  const safeMobileIdleMs = Math.max(0.5, Math.min(2, Number.isFinite(mobileIdlePrefetchBudgetMs) ? mobileIdlePrefetchBudgetMs : 1.5));
  const emptyTargets = Object.freeze([]);

  let currentSpawnChunkKey = spawnChunkKey;
  let phase = BOOT_PHASES.BOOTING;
  let paused = false;
  let pauseReason = null;
  let welcomeReady = false;
  let spawnReady = false;
  let spawnInflight = false;
  let spawnCollisionReady = false;
  let nearRingReady = false;
  let promoteChunkKey = null;
  let promotePriority = null;
  let lastCancelledChunkKey = null;
  let generation = 0;

  function computeAdaptiveBurst(mobile = isMobile, recentFrameMs = null) {
    const cap = mobile ? safeMobileBurstMs : safeDesktopBurstMs;
    if (!Number.isFinite(recentFrameMs) || recentFrameMs <= frameBudgetMs) {
      return cap;
    }
    const overage = recentFrameMs - frameBudgetMs;
    return Math.max(minBudgetMs, Math.min(cap, cap - overage));
  }

  function computeIdlePrefetchBudget(mobile = isMobile, recentFrameMs = null) {
    const cap = mobile ? safeMobileIdleMs : safeDesktopIdleMs;
    if (!Number.isFinite(recentFrameMs) || recentFrameMs <= frameBudgetMs) {
      return cap;
    }
    return Math.max(0.5, cap - (recentFrameMs - frameBudgetMs) * 0.5);
  }

  function getSnapshot(options = {}) {
    const mobile = typeof options.isMobile === 'boolean' ? options.isMobile : isMobile;
    const recentFrameMs = options.recentFrameMs ?? null;

    let burstBudgetMs = null;
    let prefetchTargets = emptyTargets;
    let priority = null;

    if (phase === BOOT_PHASES.WELCOME_REVEALING) {
      burstBudgetMs = computeAdaptiveBurst(mobile, recentFrameMs);
      priority = 'underfoot';
    } else if (phase === BOOT_PHASES.WELCOME_IDLE_PREFETCH) {
      if (!paused && !spawnReady) {
        prefetchTargets = Object.freeze([currentSpawnChunkKey]);
        burstBudgetMs = computeIdlePrefetchBudget(mobile, recentFrameMs);
        priority = 'prefetch';
      }
    } else if (phase === BOOT_PHASES.ENTERING) {
      burstBudgetMs = computeAdaptiveBurst(mobile, recentFrameMs);
      priority = promotePriority ?? 'underfoot';
    } else if (phase === BOOT_PHASES.PLAYING) {
      burstBudgetMs = null;
    }

    // Never dismiss loading before spawn chunk + collision are ready; outer ring is frame-sliced afterwards.
    const canDismissLoading = phase === BOOT_PHASES.PLAYING
      ? true
      : Boolean(spawnReady && spawnCollisionReady);
    const outerRingFrameBudgetMs = mobile ? 2.5 : 4.0;
    const ringStage = !spawnReady || !spawnCollisionReady
      ? 'spawn-collision'
      : (!nearRingReady ? 'near-ring' : (phase === BOOT_PHASES.PLAYING ? 'outer-ring' : 'steady'));

    return Object.freeze({
      phase,
      generation,
      spawnChunkKey: currentSpawnChunkKey,
      welcomeChunkKey,
      welcomeReady,
      spawnReady,
      spawnInflight,
      spawnCollisionReady,
      nearRingReady,
      canDismissLoading,
      outerRingFrameBudgetMs,
      ringStage,
      cancelledChunkKey: lastCancelledChunkKey,
      paused,
      pauseReason,
      prefetchTargets,
      promoteChunkKey,
      priority,
      burstBudgetMs,
    });
  }

  function startWelcomeReveal(options = {}) {
    if (phase !== BOOT_PHASES.BOOTING) {
      return getSnapshot(options);
    }
    phase = BOOT_PHASES.WELCOME_REVEALING;
    generation += 1;
    paused = false;
    pauseReason = null;
    return getSnapshot(options);
  }

  function update({
    welcomeChunkReady = undefined,
    spawnChunkReady = undefined,
    spawnChunkInflight = undefined,
    spawnCollisionReady: collisionReadyOverride = undefined,
    nearRingReady: nearRingReadyOverride = undefined,
    memoryPressure = false,
    documentHidden = false,
    recentFrameMs = null,
    isMobile: mobileOverride = undefined,
  } = {}) {
    if (typeof welcomeChunkReady === 'boolean') welcomeReady = welcomeChunkReady;
    if (typeof spawnChunkReady === 'boolean') {
      spawnReady = spawnChunkReady;
      if (spawnReady) spawnInflight = false;
    }
    if (typeof spawnChunkInflight === 'boolean') {
      spawnInflight = spawnReady ? false : spawnChunkInflight;
    }
    if (typeof collisionReadyOverride === 'boolean') {
      spawnCollisionReady = collisionReadyOverride;
    }
    if (typeof nearRingReadyOverride === 'boolean') {
      nearRingReady = nearRingReadyOverride;
    }

    const shouldPause = Boolean(memoryPressure || documentHidden);
    if (shouldPause) {
      paused = true;
      pauseReason = memoryPressure ? 'memoryPressure' : 'documentHidden';
    } else {
      paused = false;
      pauseReason = null;
    }

    if (phase === BOOT_PHASES.WELCOME_REVEALING && welcomeReady) {
      phase = BOOT_PHASES.WELCOME_IDLE_PREFETCH;
      generation += 1;
    } else if (phase === BOOT_PHASES.ENTERING && spawnReady && (collisionReadyOverride === undefined || spawnCollisionReady)) {
      // Preserve legacy auto-transition when caller does not track collision separately,
      // while strictly gating dismissal when collision readiness is tracked.
      if (collisionReadyOverride === undefined) spawnCollisionReady = true;
      phase = BOOT_PHASES.PLAYING;
      promoteChunkKey = null;
      promotePriority = null;
      generation += 1;
    }

    return getSnapshot({ recentFrameMs, isMobile: mobileOverride });
  }

  function setSpawnTarget(
    nextSpawnChunkKey,
    {
      spawnChunkReady = false,
      spawnChunkInflight = false,
      spawnCollisionReady: nextCollisionReady = false,
      nearRingReady: nextNearRingReady = false,
      recentFrameMs = null,
      isMobile: mobileOverride = undefined,
    } = {},
  ) {
    if (typeof nextSpawnChunkKey !== 'string' || nextSpawnChunkKey.trim().length === 0) {
      throw new TypeError('nextSpawnChunkKey must be a non-empty string');
    }
    const normalized = nextSpawnChunkKey.trim();
    if (normalized === currentSpawnChunkKey) {
      lastCancelledChunkKey = null;
      return getSnapshot({ recentFrameMs, isMobile: mobileOverride });
    }
    const previousKey = currentSpawnChunkKey;
    currentSpawnChunkKey = normalized;
    lastCancelledChunkKey = previousKey;
    spawnReady = Boolean(spawnChunkReady);
    spawnInflight = spawnReady ? false : Boolean(spawnChunkInflight);
    spawnCollisionReady = Boolean(nextCollisionReady);
    nearRingReady = Boolean(nextNearRingReady);
    if (phase === BOOT_PHASES.ENTERING) {
      promoteChunkKey = currentSpawnChunkKey;
      promotePriority = 'underfoot';
    }
    generation += 1;
    return getSnapshot({ recentFrameMs, isMobile: mobileOverride });
  }

  function enterWorld({
    spawnChunkReady = undefined,
    spawnChunkInflight = undefined,
    spawnCollisionReady: collisionReadyOverride = undefined,
    recentFrameMs = null,
    isMobile: mobileOverride = undefined,
  } = {}) {
    if (typeof spawnChunkReady === 'boolean') spawnReady = spawnChunkReady;
    if (typeof spawnChunkInflight === 'boolean') {
      spawnInflight = spawnReady ? false : spawnChunkInflight;
    }
    if (typeof collisionReadyOverride === 'boolean') {
      spawnCollisionReady = collisionReadyOverride;
    }

    const collisionOk = collisionReadyOverride === undefined ? true : spawnCollisionReady;
    if (phase === BOOT_PHASES.PLAYING || (spawnReady && collisionOk)) {
      if (collisionReadyOverride === undefined) spawnCollisionReady = true;
      phase = BOOT_PHASES.PLAYING;
      promoteChunkKey = null;
      promotePriority = null;
      generation += 1;
      const snap = getSnapshot({ recentFrameMs, isMobile: mobileOverride });
      return Object.freeze({
        ...snap,
        instantReady: true,
      });
    }

    phase = BOOT_PHASES.ENTERING;
    paused = false;
    pauseReason = null;
    promoteChunkKey = currentSpawnChunkKey;
    promotePriority = 'underfoot';
    generation += 1;
    const snap = getSnapshot({ recentFrameMs, isMobile: mobileOverride });
    return Object.freeze({
      ...snap,
      instantReady: false,
      discardProgress: false,
    });
  }

  function completeEnter(options = {}) {
    spawnReady = true;
    spawnCollisionReady = true;
    spawnInflight = false;
    phase = BOOT_PHASES.PLAYING;
    promoteChunkKey = null;
    promotePriority = null;
    generation += 1;
    return getSnapshot(options);
  }

  return Object.freeze({
    getSnapshot,
    startWelcomeReveal,
    update,
    setSpawnTarget,
    enterWorld,
    completeEnter,
    get phase() { return phase; },
    get generation() { return generation; },
  });
}
