import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

export const CELL_WIDTH = 64;
export const ENTER_RADIUS = 80;
export const LEAVE_RADIUS = 100;
const SEARCH_CELLS = Math.ceil(LEAVE_RADIUS / CELL_WIDTH);

export function createAoiGrid({lineEpoch = randomUUID()} = {}) {
  const actors = new Map();
  const cells = new Map();
  const subscribers = new Map();
  const cellKey = (x, z) => `${x},${z}`;

  function removeFromCell(id, key) {
    const cell = cells.get(key);
    cell.delete(id);
    if (!cell.size) cells.delete(key);
  }

  function upsertActor(actorId, state) {
    const x = Math.floor(state?.x / CELL_WIDTH);
    const z = Math.floor(state?.z / CELL_WIDTH);
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(z) ||
        Math.abs(x) + SEARCH_CELLS > Number.MAX_SAFE_INTEGER ||
        Math.abs(z) + SEARCH_CELLS > Number.MAX_SAFE_INTEGER ||
        !Number.isFinite(state.x) || !Number.isFinite(state.z)) throw new TypeError('Invalid AOI position');
    const previous = actors.get(actorId);
    if (previous && isDeepStrictEqual(previous.state, state)) return;
    const key = cellKey(x, z);
    actors.set(actorId, {x, z, key, state: structuredClone(state)});
    if (previous?.key === key) return;
    if (previous) removeFromCell(actorId, previous.key);
    if (!cells.has(key)) cells.set(key, new Set());
    cells.get(key).add(actorId);
  }

  function removeActor(actorId) {
    const actor = actors.get(actorId);
    if (!actor) return;
    removeFromCell(actorId, actor.key);
    actors.delete(actorId);
  }

  function isSubscribed(observerId, actorId, pinned = false) {
    if (observerId === actorId) return false;
    const observer = actors.get(observerId);
    const actor = actors.get(actorId);
    if (!observer || !actor) return false;
    const radius = subscribers.get(observerId)?.visible.has(actorId) ? LEAVE_RADIUS : ENTER_RADIUS;
    return pinned || Math.hypot(observer.state.x - actor.state.x, observer.state.z - actor.state.z) <= radius;
  }

  function computeSubscriberDiff(observerId, {pinnedIds = []} = {}) {
    if (!subscribers.has(observerId)) subscribers.set(observerId, {visible: new Map(), seq: 0});
    const subscription = subscribers.get(observerId);
    const pinned = new Set(pinnedIds);
    const candidates = new Set(pinned);
    const observer = actors.get(observerId);
    if (observer) {
      for (let dx = -SEARCH_CELLS; dx <= SEARCH_CELLS; dx++) {
        for (let dz = -SEARCH_CELLS; dz <= SEARCH_CELLS; dz++) {
          for (const id of cells.get(cellKey(observer.x + dx, observer.z + dz)) ?? []) candidates.add(id);
        }
      }
    }
    const enter = [], delta = [], leave = [];
    const visible = new Map();
    for (const actorId of candidates) {
      if (!isSubscribed(observerId, actorId, pinned.has(actorId))) continue;
      const {state} = actors.get(actorId);
      const last = subscription.visible.get(actorId);
      visible.set(actorId, state);
      if (last === state || (last && isDeepStrictEqual(last, state))) continue;
      const update = {actorId, state: structuredClone(state)};
      (last ? delta : enter).push(update);
    }
    for (const id of subscription.visible.keys()) if (!visible.has(id)) leave.push(id);
    subscription.visible = visible;
    if (enter.length || delta.length || leave.length) subscription.seq++;
    return {lineEpoch, seq: subscription.seq, enter, delta, leave};
  }

  return Object.freeze({
    upsertActor, removeActor, computeSubscriberDiff, isSubscribed,
    forgetSubscriber: id => subscribers.delete(id),
    resetBaseline: id => subscribers.get(id)?.visible.clear(),
  });
}
