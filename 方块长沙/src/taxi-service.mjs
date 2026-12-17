import { photoId } from './browser-crypto.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';

function taxiTier(vehicleId, pricePercent, vibrationScale, roadNoiseScale, meterAnnouncement) {
  return Object.freeze({
    vehicleId, pricePercent, vibrationScale, roadNoiseScale, meterAnnouncement,
  });
}

export const TAXI_TIERS = Object.freeze({
  taxi: taxiTier('changsha-taxi', 100, 0.90, 0.85, 'voice'),
  economy: taxiTier('star-hatch', 100, 1, 1, 'app'),
  comfort: taxiTier('hybrid-sedan', 140, 0.62, 0.64, 'app'),
  luxury: taxiTier('urban-suv', 240, 0.36, 0.42, 'app'),
});

const HAIL_ROAD_CLASSES = new Set(['avenue', 'street']);
const ARRIVAL_RADIUS_METERS = 8;

// Hours are decimal Changsha local time. This game tariff uses the brief's flat
// 2 coins/km in both periods. Platform tier percentages are gameplay estimates.
export function quoteTaxiFare({ distanceMeters, hour, tier = 'taxi' } = {}) {
  if (!Object.hasOwn(TAXI_TIERS, tier) || !validHour(hour) || !validDistance(distanceMeters)) {
    throw new RangeError('Invalid taxi fare input');
  }
  const baseFare = hour >= 5.5 && hour < 22 ? 8 : 10;
  const excessMeters = Math.max(0, distanceMeters - 2000);
  const fare = Math.ceil((baseFare * 1000 + excessMeters * 2) * TAXI_TIERS[tier].pricePercent / 100_000);
  if (!Number.isSafeInteger(fare)) throw new RangeError('Taxi fare exceeds the ledger range');
  return fare;
}

function validHour(hour) {
  return Number.isFinite(hour) && hour >= 0 && hour < 24;
}

function validDistance(distanceMeters) {
  return Number.isFinite(distanceMeters) && distanceMeters >= 0 && distanceMeters <= Number.MAX_SAFE_INTEGER;
}

function validPosition(pos) {
  return Number.isFinite(pos?.x) && Number.isFinite(pos?.z);
}

function copyPosition({ x, z }) {
  return Object.freeze({ x, z });
}

const failure = code => ({ ok: false, code });

// Use one session per ride. Drive the meter and arrival from the route simulation.
// The ledger adapter must atomically debit amount and record settlementId, then
// return { ok: true } both on commit and when replaying the same committed receipt.
export function createTaxiRideSession({ debitFare } = {}) {
  let ride = Object.freeze({ status: 'idle' });
  let settlement = null;
  let pendingDebit = null;

  function transition(fields) {
    ride = Object.freeze({ ...ride, ...fields });
    return { ok: true, ride };
  }

  function requestRide({ method, tier = method === 'hail' ? 'taxi' : 'economy', pickup,
    destination, roadClass, hour, balance } = {}) {
    if (ride.status !== 'idle') return failure('TAXI_RIDE_ACTIVE');
    if (!Object.hasOwn(TAXI_TIERS, tier) ||
        !((method === 'hail' && tier === 'taxi') || (method === 'app' && tier !== 'taxi'))) {
      return failure('INVALID_TAXI_SERVICE');
    }
    if (method === 'hail' && !HAIL_ROAD_CLASSES.has(roadClass)) return failure('TAXI_HAIL_ROAD_REQUIRED');
    if (!validPosition(pickup) || !validPosition(destination) || !validHour(hour)) {
      return failure('INVALID_TAXI_TRIP');
    }
    const startFare = quoteTaxiFare({ distanceMeters: 0, hour, tier });
    if (!Number.isSafeInteger(balance) || balance < startFare) return failure('INSUFFICIENT_FUNDS');
    const { vehicleId, vibrationScale, roadNoiseScale, meterAnnouncement } = TAXI_TIERS[tier];
    const experience = Object.freeze({
      vehicleId, vehicleName: vehicleSpec(vehicleId).name, vibrationScale, roadNoiseScale, meterAnnouncement,
    });
    return transition({
      status: 'requested', method, tier, pickup: copyPosition(pickup), destination: copyPosition(destination),
      hour, distanceMeters: 0, meterFare: startFare, experience,
    });
  }

  function board() {
    if (ride.status !== 'requested') return failure('TAXI_NOT_REQUESTED');
    return transition({ status: 'riding' });
  }

  function updateMeter(distanceMeters) {
    if (ride.status !== 'riding') return failure('TAXI_NOT_RIDING');
    if (!validDistance(distanceMeters) || distanceMeters < ride.distanceMeters) {
      return failure('INVALID_TAXI_DISTANCE');
    }
    const meterFare = quoteTaxiFare({ distanceMeters, hour: ride.hour, tier: ride.tier });
    return transition({ distanceMeters, meterFare });
  }

  function arrive(pos) {
    if (settlement) return { ok: true, ride, settlement };
    if (ride.status !== 'riding') return failure('TAXI_NOT_RIDING');
    if (!validPosition(pos) || Math.hypot(pos.x - ride.destination.x, pos.z - ride.destination.z) > ARRIVAL_RADIUS_METERS) {
      return failure('TAXI_DESTINATION_NOT_REACHED');
    }
    const settlementId = `taxi:${photoId()}`;
    settlement = Object.freeze({
      settlementId, amount: ride.meterFare, distanceMeters: ride.distanceMeters,
      method: ride.method, tier: ride.tier, experience: ride.experience,
    });
    return { ...transition({ status: 'arrived', settlementId }), settlement };
  }

  function settle() {
    if (ride.status === 'settled') return Promise.resolve({ ok: true, ride, settlement });
    if (pendingDebit) return pendingDebit;
    if (!settlement) return Promise.resolve(failure('TAXI_NOT_ARRIVED'));
    if (typeof debitFare !== 'function') return Promise.resolve(failure('TAXI_LEDGER_REQUIRED'));
    pendingDebit = Promise.resolve().then(async () => {
      const result = await debitFare(settlement);
      if (!result?.ok) return result ?? failure('TAXI_DEBIT_FAILED');
      return { ...transition({ status: 'settled' }), settlement };
    }).finally(() => { pendingDebit = null; });
    return pendingDebit;
  }

  return Object.freeze({ requestRide, board, updateMeter, arrive, settle, snapshot: () => ride });
}
