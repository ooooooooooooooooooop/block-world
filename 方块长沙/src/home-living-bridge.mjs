import { FURNITURE_INTERACTION_TYPES, furnitureSpec } from './home-furniture.mjs';
import { createHomeFurnitureRuntime } from './home-furniture-runtime.mjs';
import {
  CHIME_NOTES,
  SPINNER_SLICES,
  createSpinnerState,
  createWindChimeState,
  pickDialectSlip,
  pluckWindChime,
  spinToyWheel,
  stepToyWheel,
  stepWindChime,
  summarizeHomeToys,
} from './home-toys.mjs';

export const SNACK_WHEEL_SLICES = Object.freeze([
  '坡子街臭豆腐',
  '火宫殿糖油粑粑',
  '口味虾',
  '茶颜悦色',
  '冬瓜山肉肠',
  '南门口嗦粉',
  '文庙坪刮凉粉',
]);

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function normalizeAnchor(anchor) {
  if (anchor === undefined || anchor === null) return { x: 0, y: 0, z: 0 };
  if (!isPlainObject(anchor)) throw new RangeError('Invalid home anchor');
  const x = anchor.x ?? 0;
  const y = anchor.y ?? 0;
  const z = anchor.z ?? 0;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
    throw new RangeError('Invalid home anchor coordinates');
  }
  return { x, y, z };
}

function indexPlacementMetadata(placements) {
  const map = new Map();
  if (Array.isArray(placements)) {
    for (const entry of placements) {
      if (isPlainObject(entry) && typeof entry.instanceId === 'string' && typeof entry.furnitureId === 'string') {
        map.set(entry.instanceId, entry.furnitureId);
      }
    }
  } else if (isPlainObject(placements)) {
    for (const [instanceId, entry] of Object.entries(placements)) {
      if (isPlainObject(entry) && typeof entry.furnitureId === 'string') {
        map.set(instanceId, entry.furnitureId);
      }
    }
  }
  return map;
}

/**
 * Creates a unified bridge for interior furniture 3D runtime and Changsha home toys.
 * Designed for thin wiring in world.mjs / app.mjs with zero PointLights and zero rAF.
 */
export function createHomeLivingBridge({
  THREE = null,
  parent = null,
  homeId = null,
  anchor = { x: 0, y: 0, z: 0 },
  placements = [],
  skipInvalid = false,
  snackSlices = SNACK_WHEEL_SLICES,
} = {}) {
  let disposed = false;
  let runtime = null;
  let currentHomeId = null;
  let currentAnchor = normalizeAnchor(anchor);
  let placementFurnitureIds = new Map();
  let lastSkippedPlacements = Object.freeze([]);

  let dialectDrawCount = 0;
  let lastDialectSlip = null;
  let chimeState = createWindChimeState({ cooldownMs: 0 });
  let spinnerState = createSpinnerState(
    Array.isArray(snackSlices) && snackSlices.length > 0 ? snackSlices : SPINNER_SLICES,
  );
  let elapsedMs = 0;

  function assertAlive() {
    if (disposed) throw new Error('Home living bridge is disposed');
  }

  function applyAnchor(targetRoot, nextAnchor) {
    if (targetRoot?.position && typeof targetRoot.position.set === 'function') {
      targetRoot.position.set(nextAnchor.x, nextAnchor.y, nextAnchor.z);
    }
  }

  function setHome({
    homeId: nextHomeId = null,
    anchor: nextAnchor = currentAnchor,
    placements: nextPlacements = [],
    skipInvalid: nextSkipInvalid = false,
  } = {}) {
    assertAlive();
    const resolvedAnchor = normalizeAnchor(nextAnchor);

    if (nextHomeId === null || nextHomeId === undefined || nextHomeId === '') {
      if (runtime) {
        runtime.dispose();
        runtime = null;
      }
      currentHomeId = null;
      currentAnchor = resolvedAnchor;
      placementFurnitureIds.clear();
      lastSkippedPlacements = Object.freeze([]);
      return {
        mounted: false,
        homeId: null,
        anchor: { ...currentAnchor },
        skippedCount: 0,
        skipped: lastSkippedPlacements,
      };
    }

    if (!THREE) {
      throw new TypeError('THREE is required to mount home furniture runtime');
    }

    const nextRuntime = createHomeFurnitureRuntime(THREE, {
      homeId: nextHomeId,
      placements: nextPlacements,
      skipInvalid: Boolean(nextSkipInvalid),
    });

    if (runtime) {
      runtime.dispose();
      runtime = null;
    }

    runtime = nextRuntime;
    currentHomeId = nextHomeId;
    currentAnchor = resolvedAnchor;
    const skipped = typeof runtime.getSkippedPlacements === 'function'
      ? runtime.getSkippedPlacements()
      : Object.freeze([]);
    lastSkippedPlacements = skipped;
    placementFurnitureIds = typeof runtime.getActiveFurnitureMap === 'function'
      ? runtime.getActiveFurnitureMap()
      : indexPlacementMetadata(nextPlacements);
    applyAnchor(runtime.root, currentAnchor);

    if (parent && typeof parent.add === 'function') {
      parent.add(runtime.root);
    }

    return {
      mounted: true,
      homeId: currentHomeId,
      anchor: { ...currentAnchor },
      skippedCount: skipped.length,
      skipped,
    };
  }

  function syncPlacements(nextPlacements = [], options = {}) {
    assertAlive();
    if (!runtime) {
      if (Array.isArray(nextPlacements) && nextPlacements.length === 0) return [];
      if (isPlainObject(nextPlacements) && Object.keys(nextPlacements).length === 0) return [];
      throw new Error('No active home mounted');
    }
    const ids = runtime.syncPlacements(nextPlacements, options);
    const skipped = typeof runtime.getSkippedPlacements === 'function'
      ? runtime.getSkippedPlacements()
      : Object.freeze([]);
    lastSkippedPlacements = skipped;
    const activeIds = new Set(ids);
    const indexed = indexPlacementMetadata(nextPlacements);
    placementFurnitureIds = new Map([...indexed].filter(([id]) => activeIds.has(id)));
    return ids;
  }

  function resolveInteractionTypes(placementId) {
    const furnitureId = placementFurnitureIds.get(placementId);
    const spec = furnitureId ? furnitureSpec(furnitureId) : null;
    if (spec) {
      return spec.interactions.map(entry => ({
        type: entry.type,
        states: entry.states,
      }));
    }
    const types = [];
    for (const type of FURNITURE_INTERACTION_TYPES) {
      const value = runtime.getInteraction(placementId, type);
      if (value !== null) {
        types.push({ type, states: null });
      }
    }
    return types;
  }

  function toggleFurnitureInteraction(placementId, action) {
    assertAlive();
    if (!runtime) {
      return { ok: false, code: 'no-home', placementId: placementId ?? null };
    }
    if (typeof placementId !== 'string' || placementId.length === 0) {
      return { ok: false, code: 'invalid-instance', placementId: placementId ?? null };
    }

    let available;
    try {
      available = resolveInteractionTypes(placementId);
    } catch {
      return { ok: false, code: 'unknown-instance', placementId };
    }
    if (available.length === 0) {
      return { ok: false, code: 'unknown-interaction', placementId };
    }

    let targetType = null;
    let targetValue;

    if (action === undefined || action === null) {
      targetType = available[0].type;
    } else if (typeof action === 'string') {
      const byType = available.find(entry => entry.type === action);
      if (byType) {
        targetType = byType.type;
      } else {
        const byState = available.find(entry => Array.isArray(entry.states) && entry.states.includes(action));
        if (!byState) {
          return { ok: false, code: 'invalid-action', placementId };
        }
        targetType = byState.type;
        targetValue = action;
      }
    } else if (isPlainObject(action)) {
      if (typeof action.type === 'string') {
        if (!available.some(entry => entry.type === action.type)) {
          return { ok: false, code: 'unknown-interaction', placementId };
        }
        targetType = action.type;
        targetValue = action.value;
      } else if (typeof action.value === 'string') {
        const byState = available.find(entry => Array.isArray(entry.states) && entry.states.includes(action.value));
        if (!byState) {
          return { ok: false, code: 'invalid-state', placementId };
        }
        targetType = byState.type;
        targetValue = action.value;
      } else {
        targetType = available[0].type;
      }
    } else {
      return { ok: false, code: 'invalid-action', placementId };
    }

    const previousValue = runtime.getInteraction(placementId, targetType);
    if (targetValue === undefined) {
      const entry = available.find(item => item.type === targetType);
      if (!entry?.states || entry.states.length === 0) {
        return { ok: false, code: 'unknown-interaction', placementId };
      }
      const currentIndex = entry.states.indexOf(previousValue);
      targetValue = entry.states[(currentIndex + 1) % entry.states.length];
    }

    try {
      const applied = runtime.setInteraction(placementId, targetType, targetValue);
      return {
        ok: true,
        code: 'ok',
        placementId,
        type: targetType,
        previousValue,
        value: applied,
      };
    } catch {
      return { ok: false, code: 'invalid-state', placementId, type: targetType };
    }
  }

  function getFurnitureStats() {
    if (!runtime || disposed) {
      return Object.freeze({
        mounted: false,
        disposed,
        homeId: null,
        anchor: { ...currentAnchor },
        instances: 0,
        meshes: 0,
        drawCalls: 0,
        geometries: 0,
        materials: 0,
      });
    }
    return Object.freeze({
      ...runtime.getStats(),
      mounted: true,
      homeId: currentHomeId,
      anchor: { ...currentAnchor },
    });
  }

  function drawDialectSlip(seed) {
    assertAlive();
    const effectiveSeed = seed === undefined ? dialectDrawCount : seed;
    const slip = pickDialectSlip(effectiveSeed);
    dialectDrawCount += 1;
    lastDialectSlip = Object.freeze({
      ...slip,
      drawCount: dialectDrawCount,
    });
    return lastDialectSlip;
  }

  function pluckChime(index = 0, gustStrength = 0.65) {
    assertAlive();
    const nextState = pluckWindChime(chimeState, gustStrength, elapsedMs);
    const noteIndex = Number.isFinite(index)
      ? ((Math.trunc(index) % CHIME_NOTES.length) + CHIME_NOTES.length) % CHIME_NOTES.length
      : 0;
    const note = CHIME_NOTES[noteIndex];
    chimeState = Object.freeze({
      ...nextState,
      activeNote: note,
    });
    return Object.freeze({
      ...chimeState,
      index: noteIndex,
      note,
    });
  }

  function spinSnackWheel(seed, impulse = 14) {
    assertAlive();
    const effectiveSeed = seed === undefined ? spinnerState.spinCount : seed;
    spinnerState = spinToyWheel(spinnerState, impulse, effectiveSeed);
    return spinnerState;
  }

  function update(dtSec) {
    assertAlive();
    if (typeof dtSec !== 'number' || !Number.isFinite(dtSec) || dtSec < 0) {
      throw new RangeError('Invalid delta');
    }
    elapsedMs += dtSec * 1000;
    if (runtime) {
      runtime.update(dtSec);
    }
    chimeState = stepWindChime(chimeState, dtSec);
    spinnerState = stepToyWheel(spinnerState, dtSec);
    return getToysState();
  }

  function getToysState() {
    return Object.freeze({
      dialect: lastDialectSlip,
      chime: chimeState,
      spinner: spinnerState,
      summary: summarizeHomeToys({
        chime: chimeState,
        spinner: spinnerState,
        seedOrDate: lastDialectSlip?.id ?? 0,
      }),
    });
  }

  function getHomeState() {
    return Object.freeze({
      mounted: runtime !== null,
      disposed,
      homeId: currentHomeId,
      anchor: { ...currentAnchor },
      root: runtime?.root ?? null,
      skippedCount: lastSkippedPlacements.length,
    });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (runtime) {
      runtime.dispose();
      runtime = null;
    }
    currentHomeId = null;
    placementFurnitureIds.clear();
    lastSkippedPlacements = Object.freeze([]);
    lastDialectSlip = null;
    chimeState = createWindChimeState({ cooldownMs: 0 });
    spinnerState = createSpinnerState(
      Array.isArray(snackSlices) && snackSlices.length > 0 ? snackSlices : SPINNER_SLICES,
    );
  }

  if (homeId !== null && homeId !== undefined && homeId !== '') {
    setHome({ homeId, anchor: currentAnchor, placements, skipInvalid });
  }

  return Object.freeze({
    setHome,
    syncPlacements,
    toggleFurnitureInteraction,
    getFurnitureStats,
    drawDialectSlip,
    pluckChime,
    spinSnackWheel,
    update,
    getToysState,
    getHomeState,
    dispose,
  });
}
