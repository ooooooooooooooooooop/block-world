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
