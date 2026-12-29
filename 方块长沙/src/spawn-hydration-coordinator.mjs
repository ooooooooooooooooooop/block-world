export const PERMANENT_SPAWN_REASONS = Object.freeze(
  new Set(['unknown-place', 'unverified-anchor', 'unsafe-landing'])
);

export function classifyFirstSpawnFailure(reason) {
  const normalizedReason = reason ?? 'unknown-error';
  return {
    permanent: PERMANENT_SPAWN_REASONS.has(normalizedReason),
    reason: normalizedReason,
  };
}

export function createSpawnHydrationCoordinator({
  getWorld,
  onBeforeHydrate = null,
  onHydrateSuccess = null,
  onHydrateFinally = null,
} = {}) {
  let promise = null;
  let generation = 0;

  function invalidate() {
    generation += 1;
    promise = null;
    return generation;
  }

  function hydrateCoalesced() {
    const world = typeof getWorld === 'function' ? getWorld() : getWorld;
    if (!world?.ensureSpawnChunkHydrated) return Promise.resolve(false);
    if (promise) return promise;
    const gen = generation;
    const token = onBeforeHydrate?.({ generation: gen });
    let hydrateResult;
    try {
      hydrateResult = Promise.resolve(world.ensureSpawnChunkHydrated());
    } catch (error) {
      hydrateResult = Promise.reject(error);
    }
    const currentPromise = hydrateResult
      .then((result) => {
        if (gen === generation && result) {
          onHydrateSuccess?.({ result, generation: gen, token });
        }
        return result;
      })
      .finally(() => {
        onHydrateFinally?.({ generation: gen, token, currentGeneration: generation });
        if (gen === generation && promise === currentPromise) {
          promise = null;
        }
      });
    promise = currentPromise;
    return currentPromise;
  }

  async function runFirstSpawnTravel({
    target,
    quickTravel,
    setWelcomePreview = null,
    onBeforeStart = null,
    onPermanentFailure = null,
    onTransientFailure = null,
    onFinally = null,
  }) {
    onBeforeStart?.();
    const travelGen = invalidate();
    const isStale = () => travelGen !== generation;
    const startedAt = typeof performance?.now === 'function' ? performance.now() : Date.now();
    setWelcomePreview?.(false, { skipSpawnHydrate: true, deferNeighborhoodReload: true });
    let outcome = { status: 'ok', reason: null, clearFirstSpawn: false, abortStart: false, durationMs: 0 };
    try {
      const { poiId, anchorId } = target;
      const result = await quickTravel({ id: poiId, destinationAnchorId: anchorId });
      if (isStale()) {
        outcome = {
          status: 'stale',
          reason: 'superseded',
          clearFirstSpawn: false,
          abortStart: true,
          durationMs: 0,
        };
      } else if (!result?.ok) {
        const classification = classifyFirstSpawnFailure(result?.reason);
        if (classification.permanent) {
          outcome = {
            status: 'permanent-failure',
            reason: classification.reason,
            clearFirstSpawn: true,
            abortStart: false,
            durationMs: 0,
          };
          onPermanentFailure?.({ poiId, anchorId, reason: classification.reason });
        } else {
          outcome = {
            status: 'transient-failure',
            reason: classification.reason,
            clearFirstSpawn: false,
            abortStart: true,
            durationMs: 0,
          };
          onTransientFailure?.({ poiId, anchorId, reason: classification.reason, error: null });
        }
      }
    } catch (error) {
      if (isStale()) {
        outcome = {
          status: 'stale',
          reason: 'superseded',
          clearFirstSpawn: false,
          abortStart: true,
          durationMs: 0,
        };
      } else {
        const reason = error?.message || 'exception';
        outcome = {
          status: 'transient-failure',
          reason,
          clearFirstSpawn: false,
          abortStart: true,
          durationMs: 0,
        };
        onTransientFailure?.({
          poiId: target?.poiId,
          anchorId: target?.anchorId,
          reason,
          error,
        });
      }
    } finally {
      const endedAt = typeof performance?.now === 'function' ? performance.now() : Date.now();
      outcome.durationMs = Math.max(0, endedAt - startedAt);
      const stale = isStale();
      if (!stale) invalidate();
      onFinally?.();
      if (outcome.abortStart && !stale) {
        setWelcomePreview?.(true);
      }
    }
    return outcome;
  }

  return {
    invalidate,
    hydrateCoalesced,
    runFirstSpawnTravel,
    getGeneration: () => generation,
    hasInFlight: () => promise !== null,
  };
}
