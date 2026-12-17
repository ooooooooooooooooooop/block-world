export const ACTIVITY_MODES = Object.freeze([
  'walk', 'indoor', 'fishing', 'driving', 'driver_job', 'passenger', 'test_drive', 'delivery', 'carpool',
]);

const FREE_ACTIONS = new Set(['exit', 'phone']);
const EXCLUSIVE_ACTIONS = new Set(['shortcut', 'quick_travel', 'load_save', 'board', 'swap_vehicle', 'switch_network']);
let nextSessionId = 0;

const allowed = Object.freeze({ok: true});
const denied = reason => ({ok: false, reason});

export function createActivityCoordinator({initialMode = 'walk', onChange} = {}) {
  if (!ACTIVITY_MODES.includes(initialMode)) throw new RangeError(`Unknown activity: ${initialMode}`);

  let mode = initialMode;
  let generation = 0;
  let sessionId = ++nextSessionId;
  let activityKey;
  let activeAssetKey;
  let disposed = false;
  const settlements = new Map();

  const getSnapshot = () => ({mode, sessionId, generation, settling: settlements.size > 0});
  const isCurrent = (expectedGeneration, expectedSessionId) =>
    !disposed && generation === expectedGeneration && sessionId === expectedSessionId;

  function transition(nextMode, meta) {
    mode = nextMode;
    activityKey = meta?.activityKey;
    activeAssetKey = meta?.assetKey;
    generation++;
    sessionId = ++nextSessionId;
    const snapshot = getSnapshot();
    onChange?.(snapshot, meta);
    return {...allowed, snapshot};
  }

  function entryDecision(nextMode, {assetKey, activityKey: nextActivityKey} = {}) {
    if (disposed) return denied('disposed');
    if (!ACTIVITY_MODES.includes(nextMode)) return denied('unknown_mode');
    if (nextMode === 'walk') return allowed;
    for (const settlement of settlements.values()) {
      const repeats = settlement.mode === nextMode &&
        (settlement.activityKey == null || nextActivityKey == null || settlement.activityKey === nextActivityKey);
      if (repeats || settlement.assetKeys.has(assetKey)) return denied('settling');
    }
    if (mode === nextMode) return denied('already_active');
    return mode === 'walk' ? allowed : denied('activity_busy');
  }

  function exit(expectedMode = mode) {
    if (disposed) return denied('disposed');
    if (expectedMode !== mode) return denied('mode_mismatch');
    return mode === 'walk' ? {...allowed, snapshot: getSnapshot()} : transition('walk');
  }

  function enter(nextMode, meta) {
    const decision = entryDecision(nextMode, meta);
    if (!decision.ok) return decision;
    return nextMode === 'walk' ? exit() : transition(nextMode, meta);
  }

  function guardAction(actionKind, {assetKey} = {}) {
    if (disposed) return denied('disposed');
    if (FREE_ACTIONS.has(actionKind)) return allowed;
    for (const settlement of settlements.values()) {
      if (settlement.actionKinds.has(actionKind) || settlement.assetKeys.has(assetKey)) return denied('settling');
    }
    if (!EXCLUSIVE_ACTIONS.has(actionKind)) return denied('unknown_action');
    return mode === 'walk' ? allowed : denied('activity_busy');
  }

  // A completion can release its own lock after exit, without reviving the activity or its callbacks.
  function setSettling(value, {generation: expectedGeneration, sessionId: expectedSessionId,
    actionKinds = [], assetKeys = []} = {}) {
    if (disposed) return denied('disposed');
    if (value) {
      if (!isCurrent(expectedGeneration, expectedSessionId)) return denied('stale_session');
      if (mode === 'walk') return denied('no_active_activity');
      if (settlements.has(sessionId)) return denied('settling');
      const lockedAssets = new Set(assetKeys);
      if (activeAssetKey != null) lockedAssets.add(activeAssetKey);
      settlements.set(sessionId, {mode, generation, activityKey,
        actionKinds: new Set(actionKinds), assetKeys: lockedAssets});
    } else {
      const settlement = settlements.get(expectedSessionId);
      if (!settlement || settlement.generation !== expectedGeneration) return denied('stale_session');
      settlements.delete(expectedSessionId);
    }
    const snapshot = getSnapshot();
    onChange?.(snapshot);
    return {...allowed, snapshot};
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    settlements.clear();
    mode = 'walk';
    activityKey = undefined;
    activeAssetKey = undefined;
    generation++;
    sessionId = ++nextSessionId;
  }

  return {canEnter: (nextMode, meta) => entryDecision(nextMode, meta).ok, enter, exit,
    guardAction, isCurrent, getSnapshot, setSettling, dispose};
}
