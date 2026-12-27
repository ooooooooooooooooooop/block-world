import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

export const CELL_WIDTH = 64;
export const ENTER_RADIUS = 80;
export const LEAVE_RADIUS = 100;
const SEARCH_CELLS = Math.ceil(LEAVE_RADIUS / CELL_WIDTH);
const UNCHANGED = Object.freeze({changed: false, posChanged: false, cellChanged: false});
const CHANGED_POS = Object.freeze({changed: true, posChanged: true, cellChanged: false});
const CHANGED_STATE = Object.freeze({changed: true, posChanged: false, cellChanged: false});
const CHANGED_CELL = Object.freeze({changed: true, posChanged: true, cellChanged: true});

function flatRecordEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return null;
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) return null;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (!Object.hasOwn(b, k)) return false;
    const va = a[k], vb = b[k];
    if ((va !== null && typeof va === 'object') || (vb !== null && typeof vb === 'object')) return null;
    if (!Object.is(va, vb)) return false;
  }
  return true;
}

function statesEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return isDeepStrictEqual(a, b);
  if (Object.getPrototypeOf(a) !== Object.prototype || Object.getPrototypeOf(b) !== Object.prototype) {
    return isDeepStrictEqual(a, b);
  }
  if (!Object.is(a.x, b.x) || !Object.is(a.z, b.z)) return false;
  if (!Object.is(a.y, b.y) || !Object.is(a.vehicleId, b.vehicleId)) return false;
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (!Object.hasOwn(b, k)) return false;
    if (k === 'x' || k === 'y' || k === 'z' || k === 'vehicleId') continue;
    const va = a[k], vb = b[k];
    if (k === 'appearance' || k === 'seat') {
      const eq = flatRecordEqual(va, vb);
      if (eq === null) return isDeepStrictEqual(a, b);
      if (!eq) return false;
    } else {
      if ((va !== null && typeof va === 'object') || (vb !== null && typeof vb === 'object')) {
        return isDeepStrictEqual(a, b);
      }
      if (!Object.is(va, vb)) return false;
    }
  }
  return true;
}

function cloneFlatRecord(obj) {
  if (obj === null || typeof obj !== 'object') return obj;
  if (Object.getPrototypeOf(obj) !== Object.prototype) return null;
  const out = {};
  const keys = Object.keys(obj);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const v = obj[k];
    if (v !== null && typeof v === 'object') return null;
    out[k] = v;
  }
  return out;
}

function cloneState(state) {
  if (state === null || typeof state !== 'object' || Object.getPrototypeOf(state) !== Object.prototype) {
    return structuredClone(state);
  }
  const out = {};
  const keys = Object.keys(state);
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const v = state[k];
    if (v !== null && typeof v === 'object') {
      if (k === 'appearance' || k === 'seat') {
        const cloned = cloneFlatRecord(v);
        if (cloned === null) return structuredClone(state);
        out[k] = cloned;
      } else {
        return structuredClone(state);
      }
    } else {
      out[k] = v;
    }
  }
  return out;
}

function withinRadius(observerState, actorState, radius, pinned) {
  if (pinned) return true;
  const dx = observerState.x - actorState.x;
  if (Math.abs(dx) > radius) return false;
  const dz = observerState.z - actorState.z;
  if (Math.abs(dz) > radius) return false;
  return Math.hypot(dx, dz) <= radius;
}

export function createAoiGrid({lineEpoch = randomUUID()} = {}) {
  const actors = new Map();
  const cells = new Map();
  const subscribers = new Map();
  const reverseVisible = new Map();

  function addToCell(id, x, z) {
    let col = cells.get(x);
    if (!col) {
      col = new Map();
      cells.set(x, col);
    }
    let cell = col.get(z);
    if (!cell) {
      cell = new Set();
      col.set(z, cell);
    }
    cell.add(id);
  }

  function removeFromCell(id, x, z) {
    const col = cells.get(x);
    if (!col) return;
    const cell = col.get(z);
    if (!cell) return;
    cell.delete(id);
    if (!cell.size) {
      col.delete(z);
      if (!col.size) cells.delete(x);
    }
  }

  function addReverse(actorId, observerId) {
    let observers = reverseVisible.get(actorId);
    if (!observers) {
      observers = new Set();
      reverseVisible.set(actorId, observers);
    }
    observers.add(observerId);
  }

  function removeReverse(actorId, observerId) {
    const observers = reverseVisible.get(actorId);
    if (!observers) return;
    observers.delete(observerId);
    if (!observers.size) reverseVisible.delete(actorId);
  }

  function clearObserverReverse(observerId, visible) {
    for (const actorId of visible.keys()) {
      removeReverse(actorId, observerId);
    }
  }

  function upsertActor(actorId, state) {
    const x = Math.floor(state?.x / CELL_WIDTH);
    const z = Math.floor(state?.z / CELL_WIDTH);
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(z) ||
        Math.abs(x) + SEARCH_CELLS > Number.MAX_SAFE_INTEGER ||
        Math.abs(z) + SEARCH_CELLS > Number.MAX_SAFE_INTEGER ||
        !Number.isFinite(state.x) || !Number.isFinite(state.z)) throw new TypeError('Invalid AOI position');
    const previous = actors.get(actorId);
    if (previous && statesEqual(previous.state, state)) return UNCHANGED;
    const posChanged = !previous || previous.state.x !== state.x || previous.state.z !== state.z;
    const cellChanged = !previous || previous.x !== x || previous.z !== z;
    actors.set(actorId, {x, z, state: cloneState(state)});
    if (!previous) {
      addToCell(actorId, x, z);
    } else if (cellChanged) {
      removeFromCell(actorId, previous.x, previous.z);
      addToCell(actorId, x, z);
    }
    return cellChanged ? CHANGED_CELL : (posChanged ? CHANGED_POS : CHANGED_STATE);
  }

  function removeActor(actorId) {
    const actor = actors.get(actorId);
    if (!actor) return;
    removeFromCell(actorId, actor.x, actor.z);
    actors.delete(actorId);
  }

  function isSubscribed(observerId, actorId, pinned = false) {
    if (observerId === actorId) return false;
    const observer = actors.get(observerId);
    const actor = actors.get(actorId);
    if (!observer || !actor) return false;
    const radius = subscribers.get(observerId)?.visible.has(actorId) ? LEAVE_RADIUS : ENTER_RADIUS;
    return withinRadius(observer.state, actor.state, radius, pinned);
  }

  function collectAffectedObservers(actorId) {
    const affected = new Set();
    const rev = reverseVisible.get(actorId);
    if (rev) {
      for (const observerId of rev) affected.add(observerId);
    }
    const actor = actors.get(actorId);
    if (actor) {
      for (let dx = -SEARCH_CELLS; dx <= SEARCH_CELLS; dx++) {
        const col = cells.get(actor.x + dx);
        if (!col) continue;
        for (let dz = -SEARCH_CELLS; dz <= SEARCH_CELLS; dz++) {
          const cell = col.get(actor.z + dz);
          if (!cell) continue;
          for (const id of cell) {
            if (id !== actorId) affected.add(id);
          }
        }
      }
    }
    return affected;
  }

  function computeSubscriberDiff(observerId, {pinnedIds = [], clone = true} = {}) {
    let subscription = subscribers.get(observerId);
    if (!subscription) {
      subscription = {visible: new Map(), seq: 0, needsFullSync: true};
      subscribers.set(observerId, subscription);
    }
    const pinned = pinnedIds instanceof Set ? pinnedIds : new Set(pinnedIds);
    const candidates = new Set(pinned);
    const observer = actors.get(observerId);
    if (observer) {
      for (let dx = -SEARCH_CELLS; dx <= SEARCH_CELLS; dx++) {
        const col = cells.get(observer.x + dx);
        if (!col) continue;
        for (let dz = -SEARCH_CELLS; dz <= SEARCH_CELLS; dz++) {
          const cell = col.get(observer.z + dz);
          if (!cell) continue;
          for (const id of cell) candidates.add(id);
        }
      }
    }
    const enter = [], delta = [], leave = [];
    const prevVisible = subscription.visible;
    const visible = new Map();
    for (const actorId of candidates) {
      if (actorId === observerId) continue;
      const actor = actors.get(actorId);
      if (!observer || !actor) continue;
      const last = prevVisible.get(actorId);
      const radius = last !== undefined ? LEAVE_RADIUS : ENTER_RADIUS;
      if (!withinRadius(observer.state, actor.state, radius, pinned.has(actorId))) continue;
      const {state} = actor;
      visible.set(actorId, state);
      if (last === undefined) addReverse(actorId, observerId);
      if (last === state || (last && statesEqual(last, state))) continue;
      const update = {actorId, state: clone ? cloneState(state) : state};
      (last ? delta : enter).push(update);
    }
    for (const id of prevVisible.keys()) {
      if (!visible.has(id)) {
        leave.push(id);
        removeReverse(id, observerId);
      }
    }
    subscription.visible = visible;
    subscription.needsFullSync = false;
    if (enter.length || delta.length || leave.length) subscription.seq++;
    return {lineEpoch, seq: subscription.seq, enter, delta, leave};
  }

  function computeActorDiff(observerId, actorIds, {pinnedIds = [], clone = true} = {}) {
    const subscription = subscribers.get(observerId);
    if (!subscription || subscription.needsFullSync || actorIds.length !== 1) {
      return computeSubscriberDiff(observerId, {pinnedIds, clone});
    }
    const actorId = actorIds[0];
    if (actorId === observerId) {
      return {lineEpoch, seq: subscription.seq, enter: [], delta: [], leave: []};
    }
    const observer = actors.get(observerId);
    const pinned = pinnedIds instanceof Set ? pinnedIds : new Set(pinnedIds);
    const visible = subscription.visible;
    const last = visible.get(actorId);
    const actor = actors.get(actorId);
    const radius = last !== undefined ? LEAVE_RADIUS : ENTER_RADIUS;
    const inRange = Boolean(observer && actor) &&
      withinRadius(observer.state, actor.state, radius, pinned.has(actorId));
    if (inRange) {
      if (last === undefined) {
        return computeSubscriberDiff(observerId, {pinnedIds, clone});
      }
      const {state} = actor;
      if (last !== state && !statesEqual(last, state)) {
        visible.set(actorId, state);
        subscription.seq++;
        return {lineEpoch, seq: subscription.seq, enter: [], delta: [{actorId, state: clone ? cloneState(state) : state}], leave: []};
      }
      return {lineEpoch, seq: subscription.seq, enter: [], delta: [], leave: []};
    }
    if (last !== undefined) {
      visible.delete(actorId);
      removeReverse(actorId, observerId);
      subscription.seq++;
      return {lineEpoch, seq: subscription.seq, enter: [], delta: [], leave: [actorId]};
    }
    return {lineEpoch, seq: subscription.seq, enter: [], delta: [], leave: []};
  }

  function forgetSubscriber(id) {
    const subscription = subscribers.get(id);
    if (!subscription) return;
    clearObserverReverse(id, subscription.visible);
    subscribers.delete(id);
  }

  function resetBaseline(id) {
    const subscription = subscribers.get(id);
    if (!subscription) return;
    clearObserverReverse(id, subscription.visible);
    subscription.visible.clear();
    subscription.needsFullSync = true;
  }

  return Object.freeze({
    upsertActor, removeActor, computeSubscriberDiff, computeActorDiff,
    collectAffectedObservers, isSubscribed, forgetSubscriber, resetBaseline,
  });
}
