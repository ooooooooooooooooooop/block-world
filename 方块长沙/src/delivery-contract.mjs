export const DELIVERY_STATUSES = Object.freeze(['idle', 'active', 'completed', 'cancelled', 'expired']);
export const DELIVERY_ACTIVITY_ID = 'street-delivery';
export const DELIVERY_CONTRACT_VERSION = 1;

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const idOK = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_:-]{0,127}$/.test(value);
const countOK = value => Number.isSafeInteger(value) && value >= 0;
const distanceOK = value => Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;

export function deriveDeliverySettlementId(runId) {
  return idOK(runId) ? `${DELIVERY_ACTIVITY_ID}:${runId}` : null;
}

const IDLE_RUN = Object.freeze({
  runId: null, routeId: null, routeVersion: DELIVERY_CONTRACT_VERSION, status: 'idle',
  nextCheckpoint: 0, acceptedAt: 0, activeRideMs: 0, riddenDistance: 0, settlementId: null,
});

export function normalizeDeliveryRun(raw) {
  if (!isRecord(raw)) return { ...IDLE_RUN };
  const { runId, routeId, status, nextCheckpoint, acceptedAt, activeRideMs, riddenDistance, settlementId } = raw;
  const { routeVersion = DELIVERY_CONTRACT_VERSION } = raw;
  if (!DELIVERY_STATUSES.includes(status) || status === 'idle' || !idOK(runId) || !idOK(routeId) ||
    !Number.isSafeInteger(routeVersion) || routeVersion < 1) return { ...IDLE_RUN };

  // Keep valid persisted route versions for the ledger's route-version check.
  return {
    runId, routeId, routeVersion, status,
    nextCheckpoint: countOK(nextCheckpoint) ? nextCheckpoint : 0,
    acceptedAt: countOK(acceptedAt) ? acceptedAt : 0,
    activeRideMs: countOK(activeRideMs) ? activeRideMs : 0,
    riddenDistance: distanceOK(riddenDistance) ? riddenDistance : 0,
    settlementId: status === 'completed' && settlementId === deriveDeliverySettlementId(runId) ? settlementId : null,
  };
}

function hasExactFields(input, fields) {
  return isRecord(input) && Reflect.ownKeys(input).length === fields.length &&
    fields.every(field => Object.hasOwn(input, field));
}

// Validators return a fresh accepted payload or null. The ledger owns payout and progress decisions.
export function validateBeginDeliveryInput(input) {
  if (!hasExactFields(input, ['operationId', 'routeId'])) return null;
  const { operationId, routeId } = input;
  return idOK(operationId) && idOK(routeId) ? { operationId, routeId } : null;
}

export function validateAdvanceDeliveryInput(input) {
  if (!hasExactFields(input, ['runId', 'checkpointId', 'evidence'])) return null;
  const { runId, checkpointId, evidence } = input;
  if (!idOK(runId) || !idOK(checkpointId) ||
    !hasExactFields(evidence, ['activeRideMs', 'riddenDistance'])) return null;
  // The world supplies the simulated time and metres accrued since the previous accepted checkpoint.
  const { activeRideMs, riddenDistance } = evidence;
  return countOK(activeRideMs) && distanceOK(riddenDistance)
    ? { runId, checkpointId, evidence: { activeRideMs, riddenDistance } }
    : null;
}

export function validateCompleteDeliveryInput(input) {
  if (!hasExactFields(input, ['runId', 'settlementId'])) return null;
  const { runId, settlementId } = input;
  const expected = deriveDeliverySettlementId(runId);
  return expected !== null && settlementId === expected ? { runId, settlementId } : null;
}

export function validateCancelDeliveryInput(input) {
  if (!hasExactFields(input, ['runId'])) return null;
  const { runId } = input;
  return idOK(runId) ? { runId } : null;
}

export function validateEquipVehiclePartInput(input) {
  if (!hasExactFields(input, ['operationId', 'sku'])) return null;
  const { operationId, sku } = input;
  // The ledger checks that the SKU maps to a vehicle part and is owned.
  return idOK(operationId) && idOK(sku) ? { operationId, sku } : null;
}
