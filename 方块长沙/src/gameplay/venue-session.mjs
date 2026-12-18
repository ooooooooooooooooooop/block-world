/**
 * L4 gameplay VenueSession state machine.
 *
 * Single source of truth for whether the player is entering, inside, or exiting
 * a static or dynamic (OSM) venue. All world/city-specific lookups, archetype
 * resolution, dynamic venue synthesis, chunk support leases, landing resolution,
 * and enter/exit side effects are injected through pluggable hooks.
 *
 * Architectural boundaries:
 * - Pure L4 gameplay module: zero imports from `src/app/`, zero Three.js/DOM
 *   globals, zero direct chunk Map mutations, zero PointLight / rAF usage.
 */

export const VENUE_SESSION_STATES = Object.freeze([
  'idle',
  'entering',
  'inside',
  'exiting',
]);

export const DEFAULT_ENTER_RADIUS_M = 18;

const DEFAULT_POSITION = Object.freeze({ x: 0, y: 0, z: 0 });

function assertPositiveFiniteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a finite positive number, received: ${String(value)}`);
  }
  return value;
}

function assertOptionalFunction(fn, name) {
  if (fn !== undefined && fn !== null && typeof fn !== 'function') {
    throw new TypeError(`${name} must be a function when provided`);
  }
  return fn ?? null;
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object') return value;
  if (Object.isFrozen(value)) return value;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      deepFreeze(value[i]);
    }
  } else {
    for (const key of Object.keys(value)) {
      deepFreeze(value[key]);
    }
  }
  return Object.freeze(value);
}

function normalizePosition(input) {
  const src = input?.position && typeof input.position === 'object' ? input.position : input;
  if (!src || typeof src !== 'object') {
    return { ...DEFAULT_POSITION };
  }
  const x = typeof src.x === 'number' && Number.isFinite(src.x) ? src.x : 0;
  const y = typeof src.y === 'number' && Number.isFinite(src.y) ? src.y : 0;
  const z = typeof src.z === 'number' && Number.isFinite(src.z) ? src.z : 0;
  return { x, y, z };
}

function normalizeChunkKeys(...sources) {
  const out = [];
  const seen = new Set();

  const pushKey = (key) => {
    if (typeof key !== 'string') return;
    const trimmed = key.trim();
    if (!trimmed || seen.has(trimmed)) return;
    seen.add(trimmed);
    out.push(trimmed);
  };

  const ingest = (source) => {
    if (!source) return;
    if (typeof source === 'string') {
      pushKey(source);
      return;
    }
    if (Array.isArray(source) || source instanceof Set) {
      for (const item of source) {
        pushKey(item);
      }
    }
  };

  for (const source of sources) {
    ingest(source);
  }
  return out;
}

function extractVenueId(venue, fallbackBuilding = null) {
  const candidates = [
    venue?.venueId,
    venue?.id,
    venue?.portalId,
    fallbackBuilding?.id,
    fallbackBuilding?.sourceKey,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return null;
}

function extractVenueKind(venue, archetype, isDynamic, fallbackBuilding = null) {
  const archetypeKind =
    typeof archetype === 'string'
      ? archetype
      : archetype?.kind ?? archetype?.type ?? archetype?.id ?? null;

  const candidates = [
    venue?.kind,
    venue?.venueKind,
    venue?.archetype,
    venue?.type,
    archetypeKind,
    fallbackBuilding?.category,
    fallbackBuilding?.kind,
    isDynamic ? 'dynamic' : 'static',
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return isDynamic ? 'dynamic' : 'static';
}

function readBuildingDistance(building, position) {
  if (!building || typeof building !== 'object') return Number.POSITIVE_INFINITY;
  if (typeof building.distanceM === 'number' && Number.isFinite(building.distanceM)) {
    return building.distanceM;
  }
  if (typeof building.distance === 'number' && Number.isFinite(building.distance)) {
    return building.distance;
  }
  const bx =
    typeof building.x === 'number' && Number.isFinite(building.x)
      ? building.x
      : typeof building.center?.x === 'number' && Number.isFinite(building.center.x)
        ? building.center.x
        : null;
  const bz =
    typeof building.z === 'number' && Number.isFinite(building.z)
      ? building.z
      : typeof building.center?.z === 'number' && Number.isFinite(building.center.z)
        ? building.center.z
        : null;
  if (bx !== null && bz !== null) {
    return Math.hypot(bx - position.x, bz - position.z);
  }
  return 0;
}

function pickSortedDynamicCandidates(rawBuildings, position, radiusM) {
  if (!Array.isArray(rawBuildings) || rawBuildings.length === 0) return [];
  return rawBuildings
    .filter((item) => item && typeof item === 'object')
    .map((building, index) => ({
      building,
      index,
      distanceM: readBuildingDistance(building, position),
    }))
    .filter((entry) => entry.distanceM <= radiusM)
    .sort((a, b) => a.distanceM - b.distanceM || a.index - b.index)
    .map((entry) => entry.building);
}

function isValidLanding(landing) {
  return (
    Boolean(landing) &&
    typeof landing === 'object' &&
    typeof landing.x === 'number' &&
    Number.isFinite(landing.x) &&
    typeof landing.z === 'number' &&
    Number.isFinite(landing.z)
  );
}

function normalizeLanding(landing) {
  return {
    ...landing,
    x: landing.x,
    y: typeof landing.y === 'number' && Number.isFinite(landing.y) ? landing.y : 0,
    z: landing.z,
  };
}

/**
 * Creates a standalone, pluggable VenueSession controller.
 *
 * @param {object} [options]
 * @param {Function} [options.findStaticVenue]
 * @param {Function} [options.queryNearbyBuildings]
 * @param {Function} [options.resolveArchetype]
 * @param {Function} [options.buildDynamicVenueSpec]
 * @param {Function} [options.acquireSupportLease]
 * @param {Function} [options.resolveLanding]
 * @param {Function} [options.resolveSupportChunks]
 * @param {Function} [options.onEnter]
 * @param {Function} [options.onExit]
 * @param {number} [options.enterRadiusM=18]
 */
export function createVenueSession({
  findStaticVenue,
  queryNearbyBuildings,
  resolveArchetype,
  buildDynamicVenueSpec,
  acquireSupportLease,
  resolveLanding,
  resolveSupportChunks,
  onEnter,
  onExit,
  enterRadiusM = DEFAULT_ENTER_RADIUS_M,
} = {}) {
  const staticFinder = assertOptionalFunction(findStaticVenue, 'findStaticVenue');
  const buildingQuery = assertOptionalFunction(queryNearbyBuildings, 'queryNearbyBuildings');
  const archetypeResolver = assertOptionalFunction(resolveArchetype, 'resolveArchetype');
  const dynamicSpecBuilder = assertOptionalFunction(buildDynamicVenueSpec, 'buildDynamicVenueSpec');
  const leaseAcquirer = assertOptionalFunction(acquireSupportLease, 'acquireSupportLease');
  const landingResolver = assertOptionalFunction(resolveLanding, 'resolveLanding');
  const supportChunksResolver = assertOptionalFunction(resolveSupportChunks, 'resolveSupportChunks');
  const enterHook = assertOptionalFunction(onEnter, 'onEnter');
  const exitHook = assertOptionalFunction(onExit, 'onExit');
  const defaultRadiusM = assertPositiveFiniteNumber(enterRadiusM, 'enterRadiusM');

  let state = 'idle';
  let generation = 0;
  let disposed = false;

  let activeVenueId = null;
  let activeVenueKind = null;
  let activeIsDynamic = false;
  let activeVenueSpec = null;
  let activeBuilding = null;
  let activeArchetype = null;
  let activeEntryPosition = null;
  let activeLeaseHandle = null;
  let activeLeasedChunks = [];

  // Tracks every acquired-but-not-yet-released lease handle (including in-flight enters)
  // so cancel() and dispose() can deterministically guarantee zero leaked leases.
  const openLeaseHandles = new Set();

  function trackLease(rawLease, requestedChunks) {
    if (!rawLease || (typeof rawLease !== 'object' && typeof rawLease !== 'function')) {
      return null;
    }
    const releaseFn =
      typeof rawLease === 'function'
        ? rawLease
        : typeof rawLease.release === 'function'
          ? () => rawLease.release()
          : null;

    if (!releaseFn) {
      throw new TypeError('acquireSupportLease must return an object with a release() method');
    }

    const leaseChunks = normalizeChunkKeys(
      rawLease.chunkKeys,
      rawLease.chunks,
      requestedChunks
    );

    const handle = {
      raw: rawLease,
      chunks: leaseChunks,
      released: false,
      lastError: null,
      release({ suppressError = false } = {}) {
        if (handle.released) return false;
        try {
          releaseFn();
          handle.released = true;
          handle.lastError = null;
          openLeaseHandles.delete(handle);
          return true;
        } catch (error) {
          handle.lastError = error;
          // Keep handle registered in openLeaseHandles so later retry/dispose can still release it.
          if (suppressError) return false;
          throw error;
        }
      },
    };

    openLeaseHandles.add(handle);
    return handle;
  }

  function releaseAllOpenLeases() {
    const errors = [];
    for (const handle of [...openLeaseHandles]) {
      try {
        handle.release();
      } catch (error) {
        errors.push(error);
      }
    }
    return errors;
  }

  function clearActiveState() {
    activeVenueId = null;
    activeVenueKind = null;
    activeIsDynamic = false;
    activeVenueSpec = null;
    activeBuilding = null;
    activeArchetype = null;
    activeEntryPosition = null;
    activeLeaseHandle = null;
    activeLeasedChunks = [];
  }

  function buildQueryContext(input = {}) {
    const raw = input && typeof input === 'object' ? input : {};
    const position = normalizePosition(raw);
    const radiusM =
      raw.radiusM !== undefined
        ? assertPositiveFiniteNumber(raw.radiusM, 'radiusM')
        : defaultRadiusM;
    return {
      ...raw,
      position,
      x: position.x,
      y: position.y,
      z: position.z,
      radiusM,
      maxDistanceM: radiusM,
    };
  }

  async function resolveCandidate(input = {}) {
    const queryCtx = buildQueryContext(input);

    // 1. Static venues always take precedence over dynamic OSM buildings.
    if (staticFinder) {
      const staticVenue = await staticFinder(queryCtx);
      if (staticVenue && typeof staticVenue === 'object') {
        const venueId = extractVenueId(staticVenue);
        const venueKind = extractVenueKind(staticVenue, null, false, null);
        return {
          venue: staticVenue,
          venueId,
          venueKind,
          isDynamic: false,
          building: null,
          archetype: null,
          queryCtx,
        };
      }
    }

    // 2. Fall back to dynamic OSM building discovery + archetype resolution + spec synthesis.
    if (buildingQuery) {
      const rawBuildings = await buildingQuery(queryCtx);
      const candidates = pickSortedDynamicCandidates(
        rawBuildings,
        queryCtx.position,
        queryCtx.radiusM
      );

      for (const building of candidates) {
        const archetype = archetypeResolver
          ? await archetypeResolver(building, queryCtx)
          : building.archetype ?? null;

        if (archetypeResolver && !archetype) {
          continue;
        }

        const venueSpec = dynamicSpecBuilder
          ? await dynamicSpecBuilder({
              building,
              archetype,
              position: queryCtx.position,
              context: queryCtx,
            })
          : {
              id: extractVenueId(null, building),
              kind: extractVenueKind(null, archetype, true, building),
              building,
              archetype,
              chunkKey: building.chunkKey ?? null,
              chunkKeys: building.chunkKeys ?? null,
              supportChunks: building.supportChunks ?? null,
            };

        if (!venueSpec || typeof venueSpec !== 'object') {
          continue;
        }

        const venueId = extractVenueId(venueSpec, building);
        const venueKind = extractVenueKind(venueSpec, archetype, true, building);
        return {
          venue: venueSpec,
          venueId,
          venueKind,
          isDynamic: true,
          building,
          archetype,
          queryCtx,
        };
      }
    }

    return null;
  }

  async function computeSupportChunks(candidate, queryCtx) {
    if (supportChunksResolver) {
      const resolved = await supportChunksResolver({
        venue: candidate.venue,
        building: candidate.building,
        archetype: candidate.archetype,
        isDynamic: candidate.isDynamic,
        position: queryCtx.position,
        context: queryCtx,
      });
      return normalizeChunkKeys(resolved);
    }

    return normalizeChunkKeys(
      queryCtx.supportChunks,
      queryCtx.chunkKeys,
      queryCtx.chunkKey,
      candidate.venue?.supportChunks,
      candidate.venue?.chunkKeys,
      candidate.venue?.chunkKey,
      candidate.building?.supportChunks,
      candidate.building?.chunkKeys,
      candidate.building?.chunkKey
    );
  }

  function getSnapshot() {
    return deepFreeze({
      state,
      generation,
      activeVenueId,
      activeVenueKind,
      isDynamic: activeIsDynamic,
      leasedChunks: [...activeLeasedChunks],
    });
  }

  function isEnteringStale(opGen) {
    return disposed || generation !== opGen || state !== 'entering';
  }

  function isExitingStale(opGen) {
    return disposed || generation !== opGen || state !== 'exiting';
  }

  async function enter(input = {}) {
    if (disposed) {
      return { ok: false, reason: 'disposed', generation, snapshot: getSnapshot() };
    }
    if (state === 'inside') {
      return { ok: false, reason: 'already-inside', generation, snapshot: getSnapshot() };
    }
    if (state !== 'idle') {
      return { ok: false, reason: 'busy', generation, snapshot: getSnapshot() };
    }

    let queryCtx;
    try {
      queryCtx = buildQueryContext(input);
    } catch (error) {
      return { ok: false, reason: 'invalid-input', error, generation, snapshot: getSnapshot() };
    }

    generation += 1;
    const opGen = generation;
    state = 'entering';

    let leaseHandle = null;

    try {
      const candidate = await resolveCandidate(queryCtx);
      if (isEnteringStale(opGen)) {
        return { ok: false, reason: 'stale-generation', generation: opGen, snapshot: getSnapshot() };
      }

      if (!candidate) {
        state = 'idle';
        return { ok: false, reason: 'no-venue-found', generation: opGen, snapshot: getSnapshot() };
      }

      const requestedChunks = await computeSupportChunks(candidate, queryCtx);
      if (isEnteringStale(opGen)) {
        return { ok: false, reason: 'stale-generation', generation: opGen, snapshot: getSnapshot() };
      }

      let leasedChunks = requestedChunks;
      if (leaseAcquirer) {
        const rawLease = await leaseAcquirer(requestedChunks, {
          venue: candidate.venue,
          venueId: candidate.venueId,
          venueKind: candidate.venueKind,
          isDynamic: candidate.isDynamic,
          building: candidate.building,
          archetype: candidate.archetype,
          generation: opGen,
          position: queryCtx.position,
          context: queryCtx,
        });

        if (!rawLease) {
          throw new Error('acquireSupportLease returned no lease handle');
        }

        leaseHandle = trackLease(rawLease, requestedChunks);
        leasedChunks = leaseHandle.chunks;

        if (isEnteringStale(opGen)) {
          leaseHandle.release();
          return { ok: false, reason: 'stale-generation', generation: opGen, snapshot: getSnapshot() };
        }
      }

      if (enterHook) {
        const enterOutcome = await enterHook({
          venue: candidate.venue,
          venueId: candidate.venueId,
          venueKind: candidate.venueKind,
          isDynamic: candidate.isDynamic,
          building: candidate.building,
          archetype: candidate.archetype,
          generation: opGen,
          leasedChunks: [...leasedChunks],
          position: { ...queryCtx.position },
          context: queryCtx,
        });

        if (isEnteringStale(opGen)) {
          leaseHandle?.release();
          return { ok: false, reason: 'stale-generation', generation: opGen, snapshot: getSnapshot() };
        }

        if (enterOutcome === false || (enterOutcome && typeof enterOutcome === 'object' && enterOutcome.ok === false)) {
          leaseHandle?.release();
          state = 'idle';
          clearActiveState();
          return {
            ok: false,
            reason: (enterOutcome && enterOutcome.reason) || 'enter-rejected',
            generation: opGen,
            snapshot: getSnapshot(),
          };
        }
      }

      if (isEnteringStale(opGen)) {
        leaseHandle?.release();
        return { ok: false, reason: 'stale-generation', generation: opGen, snapshot: getSnapshot() };
      }

      state = 'inside';
      activeVenueId = candidate.venueId;
      activeVenueKind = candidate.venueKind;
      activeIsDynamic = candidate.isDynamic;
      activeVenueSpec = candidate.venue;
      activeBuilding = candidate.building;
      activeArchetype = candidate.archetype;
      activeEntryPosition = { ...queryCtx.position };
      activeLeaseHandle = leaseHandle;
      activeLeasedChunks = [...leasedChunks];

      return {
        ok: true,
        state,
        generation: opGen,
        venue: candidate.venue,
        isDynamic: candidate.isDynamic,
        snapshot: getSnapshot(),
      };
    } catch (error) {
      leaseHandle?.release();
      if (!disposed && generation === opGen && state === 'entering') {
        state = 'idle';
        clearActiveState();
      }
      return {
        ok: false,
        reason: 'enter-failed',
        error,
        generation: opGen,
        snapshot: getSnapshot(),
      };
    }
  }

  async function exit(input = {}) {
    if (disposed) {
      return { ok: false, reason: 'disposed', generation, snapshot: getSnapshot() };
    }
    if (state === 'idle') {
      return { ok: false, reason: 'not-inside', generation, snapshot: getSnapshot() };
    }
    if (state !== 'inside') {
      return { ok: false, reason: 'busy', generation, snapshot: getSnapshot() };
    }

    generation += 1;
    const opGen = generation;
    state = 'exiting';

    const current = {
      venueId: activeVenueId,
      venueKind: activeVenueKind,
      isDynamic: activeIsDynamic,
      venue: activeVenueSpec,
      building: activeBuilding,
      archetype: activeArchetype,
      entryPosition: activeEntryPosition ? { ...activeEntryPosition } : { ...DEFAULT_POSITION },
      leaseHandle: activeLeaseHandle,
      leasedChunks: [...activeLeasedChunks],
    };

    try {
      let landing = null;
      if (landingResolver) {
        landing = await landingResolver({
          venue: current.venue,
          venueId: current.venueId,
          venueKind: current.venueKind,
          isDynamic: current.isDynamic,
          building: current.building,
          archetype: current.archetype,
          entryPosition: { ...current.entryPosition },
          leasedChunks: [...current.leasedChunks],
          generation: opGen,
          context: input && typeof input === 'object' ? { ...input } : {},
        });
      } else {
        landing =
          current.venue?.outdoorReturnPoints?.[0] ??
          current.venue?.door ??
          current.entryPosition;
      }

      if (isExitingStale(opGen)) {
        return { ok: false, reason: 'stale-generation', generation: opGen, snapshot: getSnapshot() };
      }

      if (!isValidLanding(landing)) {
        throw new Error('resolveLanding returned an invalid outdoor landing position');
      }

      const normalizedLanding = normalizeLanding(landing);

      if (exitHook) {
        const exitOutcome = await exitHook({
          venue: current.venue,
          venueId: current.venueId,
          venueKind: current.venueKind,
          isDynamic: current.isDynamic,
          building: current.building,
          archetype: current.archetype,
          landing: { ...normalizedLanding },
          leasedChunks: [...current.leasedChunks],
          generation: opGen,
          context: input && typeof input === 'object' ? { ...input } : {},
        });

        if (isExitingStale(opGen)) {
          return { ok: false, reason: 'stale-generation', generation: opGen, snapshot: getSnapshot() };
        }

        if (exitOutcome === false || (exitOutcome && typeof exitOutcome === 'object' && exitOutcome.ok === false)) {
          state = 'inside';
          return {
            ok: false,
            reason: (exitOutcome && exitOutcome.reason) || 'exit-rejected',
            generation: opGen,
            snapshot: getSnapshot(),
          };
        }
      }

      if (isExitingStale(opGen)) {
        return { ok: false, reason: 'stale-generation', generation: opGen, snapshot: getSnapshot() };
      }

      current.leaseHandle?.release();
      state = 'idle';
      clearActiveState();

      return {
        ok: true,
        state,
        generation: opGen,
        landing: normalizedLanding,
        snapshot: getSnapshot(),
      };
    } catch (error) {
      if (!disposed && generation === opGen && state === 'exiting') {
        state = 'inside';
      }
      return {
        ok: false,
        reason: 'exit-failed',
        error,
        generation: opGen,
        snapshot: getSnapshot(),
      };
    }
  }

  function cancel() {
    if (disposed) {
      return { cancelled: false, reason: 'disposed', generation, snapshot: getSnapshot() };
    }
    if (state === 'entering') {
      generation += 1;
      releaseAllOpenLeases();
      state = 'idle';
      clearActiveState();
      return { cancelled: true, generation, snapshot: getSnapshot() };
    }
    if (state === 'exiting') {
      generation += 1;
      state = 'inside';
      return { cancelled: true, generation, snapshot: getSnapshot() };
    }
    return { cancelled: false, reason: 'no-transition', generation, snapshot: getSnapshot() };
  }

  function dispose() {
    if (!disposed) {
      disposed = true;
      generation += 1;
      state = 'idle';
      clearActiveState();
    }
    const releaseErrors = releaseAllOpenLeases();
    if (releaseErrors.length === 1) {
      throw releaseErrors[0];
    }
    if (releaseErrors.length > 1) {
      throw new AggregateError(releaseErrors, `Failed to release ${releaseErrors.length} support lease(s) during dispose`);
    }
    return getSnapshot();
  }

  return Object.freeze({
    enter,
    exit,
    cancel,
    resolveCandidate,
    getSnapshot,
    dispose,
  });
}
