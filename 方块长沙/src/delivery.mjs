import {
  deriveDeliverySettlementId, normalizeDeliveryRun,
  validateAdvanceDeliveryInput, validateBeginDeliveryInput, validateCompleteDeliveryInput,
} from './delivery-contract.mjs';
import {VEHICLE_KINDS, vehicleProfile} from './scooter-contract.mjs';

const MAX_WORLD_TICK_MS = 100;
const MIN_MOVE = 0.001;
const STOP_SPEED = 0.15;
const PARK_MS = 600;
const unavailable = new Set(['missing-chunk', 'chunk-loading', 'chunk-unavailable']);
const positionOK = point => [point?.x, point?.y, point?.z].every(Number.isFinite);
const inZone = (point, zone) => positionOK(point) &&
  Math.hypot(point.x - zone.x, point.z - zone.z) <= zone.radius &&
  Math.abs(point.y - zone.y) <= zone.verticalTolerance;

export function qualifyDeliveryPickup(route, position, operationId) {
  return route && inZone(position, route.pickup)
    ? validateBeginDeliveryInput({operationId, routeId:route.routeId}) : null;
}

// The world calls sample immediately after each physics update, with the same
// simulated dt. Bind reset to onPositionReset and scene/visibility changes.
// The ledger owns persistence, checkpoint acknowledgements and coin settlement.
export function createDeliveryProgress(route, rawRun) {
  const run = normalizeDeliveryRun(rawRun);
  if (run.status !== 'active' || run.routeId !== route?.routeId ||
      run.routeVersion !== route.version || run.nextCheckpoint > route.checkpoints.length) return null;
  let nextCheckpoint = run.nextCheckpoint, previous = null, pending = null;
  let rideMs = 0, ridden = 0, parkedMs = 0;
  let savedMs = run.activeRideMs, savedDistance = run.riddenDistance;
  let started = false;

  function reset() {
    previous = null;
    parkedMs = 0;
    started = false;
  }

  function sample(state, dtMs, kind = 'bike') {
    if (!positionOK(state) || !VEHICLE_KINDS.includes(kind) || !Number.isFinite(dtMs) ||
        dtMs <= 0 || dtMs > MAX_WORLD_TICK_MS || unavailable.has(state.mobility?.stopReason) ||
        unavailable.has(state.blocked?.code)) {
      reset();
      return;
    }
    const last = previous;
    const {mode, speed, distanceRidden} = state.mobility ?? {};
    if (!Number.isFinite(speed) || speed < 0 || !Number.isFinite(distanceRidden) || distanceRidden < 0) {
      reset();
      return;
    }
    previous = {x:state.x, y:state.y, z:state.z, kind, mode, distanceRidden};
    if (!last || last.kind !== kind) {
      parkedMs = 0;
      return;
    }
    const displacement = Math.hypot(state.x - last.x, state.z - last.z);
    const delta = distanceRidden - last.distanceRidden;
    const maxDistance = vehicleProfile(kind).speed.sprint * dtMs / 1000 + .01;
    if (delta < 0 || delta > maxDistance || displacement > maxDistance ||
        Math.abs(state.y - last.y) > .35 || (delta + .005 < displacement && mode === 'ride')) {
      reset();
      return;
    }
    if (last.mode === 'ride' && mode === 'ride' && displacement >= MIN_MOVE && delta >= MIN_MOVE) {
      started = true;
      rideMs += dtMs;
      ridden += delta;
      const checkpoint = route.checkpoints[nextCheckpoint];
      const final = nextCheckpoint === route.checkpoints.length - 1;
      if (!pending && checkpoint && inZone(state, checkpoint) && (!final ||
          savedMs + rideMs >= route.minRideMs && savedDistance + ridden >= route.minRideDistance)) {
        pending = validateAdvanceDeliveryInput({runId:run.runId, checkpointId:checkpoint.id,
          evidence:{activeRideMs:Math.floor(rideMs), riddenDistance:ridden}});
      }
    }
    if (started && mode === 'ride' && speed <= STOP_SPEED && displacement < MIN_MOVE &&
        delta < MIN_MOVE && inZone(state, route.checkpoints.at(-1))) {
      parkedMs += dtMs;
    } else {
      parkedMs = 0;
    }
  }

  function acknowledge(raw) {
    const accepted = normalizeDeliveryRun(raw);
    if (!pending || accepted.runId !== run.runId || accepted.routeId !== route.routeId ||
        accepted.routeVersion !== route.version || accepted.status !== 'active' ||
        accepted.nextCheckpoint !== nextCheckpoint + 1 ||
        accepted.activeRideMs < savedMs + pending.evidence.activeRideMs ||
        accepted.riddenDistance + 1e-6 < savedDistance + pending.evidence.riddenDistance) return false;
    nextCheckpoint = accepted.nextCheckpoint;
    savedMs = accepted.activeRideMs;
    savedDistance = accepted.riddenDistance;
    rideMs -= pending.evidence.activeRideMs;
    ridden = Math.max(0, ridden - pending.evidence.riddenDistance);
    pending = null;
    return true;
  }

  const workflow = {
    sample, reset, acknowledge,
    getAdvanceInput: () => pending && structuredClone(pending),
    getProgress: () => ({nextCheckpoint, activeRideMs:savedMs + Math.floor(rideMs),
      riddenDistance:savedDistance + ridden, parked:parkedMs >= PARK_MS}),
    getCompleteInput() {
      if (nextCheckpoint !== route.checkpoints.length || parkedMs < PARK_MS) return null;
      return validateCompleteDeliveryInput({runId:run.runId, settlementId:deriveDeliverySettlementId(run.runId)});
    },
  };
  return {
    ...workflow,
    verifyCheckpoint(current, action) {
      return current.runId === run.runId && current.nextCheckpoint === nextCheckpoint && pending !== null &&
        action.runId === run.runId && action.checkpointId === pending.checkpointId &&
        action.evidence.activeRideMs === pending.evidence.activeRideMs &&
        action.evidence.riddenDistance === pending.evidence.riddenDistance;
    },
    canComplete(current) {
      return current.runId === run.runId && current.nextCheckpoint === nextCheckpoint &&
        workflow.getCompleteInput() !== null;
    },
  };
}

