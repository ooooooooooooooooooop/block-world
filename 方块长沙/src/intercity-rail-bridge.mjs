import * as THREE from 'three';
import { createAirportEdgePortal } from './airport-edge-portal.mjs';
import { createMaglevRideSession, quoteMaglevFare } from './maglev-ride-session.mjs';
import { createMaglevVoxel } from './maglev-voxel.mjs';
import { loadRailNetwork } from './rail-network.mjs';
import { createRailRideSession } from './rail-ride-session.mjs';

/**
 * Unified long-distance rail & airport portal bridge for Block Changsha:
 * - Mounts Changsha Huanghua Airport (CSX/ZGHA) east-edge portal & FIDS board
 * - Drives Changsha Maglev Express (140 km/h, 10/20 CNY real fares, east portal turnaround)
 * - Drives Changsha-Zhuzhou-Xiangtan intercity rail session (idempotent debit, early/terminal alight)
 *
 * Designed for thin wiring in world.mjs / app.mjs.
 * Zero point lights, zero independent animation loop, idempotent dispose().
 */

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNum(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function normalizeClockHour(clockHour) {
  if (!isFiniteNum(clockHour)) return 12;
  const mod = clockHour % 24;
  return mod < 0 ? mod + 24 : mod;
}

function normalizeWeather(weather) {
  if (typeof weather === 'string' && weather.trim()) return weather.trim().toLowerCase();
  if (isRecord(weather) && typeof weather.kind === 'string' && weather.kind.trim()) {
    return weather.kind.trim().toLowerCase();
  }
  return 'clear';
}

function resolveRailNetwork(raw) {
  if (!raw) return null;
  if (isRecord(raw) && raw.valid === true && typeof raw.quoteFare === 'function') {
    return raw;
  }
  if (isRecord(raw) && raw.schema === 'changsha-transit/v1') {
    const loaded = loadRailNetwork(raw);
    return loaded.valid ? loaded : null;
  }
  return null;
}

function resolvePortalOptions(portalOptions, transitData) {
  const base = isRecord(portalOptions) ? { ...portalOptions } : {};
  if (!base.position) {
    const boundary = transitData?.maglev?.track?.worldEntryBoundary;
    if (isRecord(boundary) && isFiniteNum(boundary.x) && isFiniteNum(boundary.z)) {
      base.position = {
        x: boundary.x,
        y: isFiniteNum(boundary.y) ? boundary.y : 12,
        z: boundary.z,
      };
    }
  }
  return base;
}

export { quoteMaglevFare };

export function createIntercityRailBridge(options = {}) {
  const opts = isRecord(options) ? options : {};
  const parent = opts.parent && typeof opts.parent.add === 'function' ? opts.parent : null;
  const transitData = isRecord(opts.transitData) ? opts.transitData : null;
  const railNetwork = resolveRailNetwork(opts.railNetwork);
  const onDebitFare = typeof opts.onDebitFare === 'function' ? opts.onDebitFare : null;
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const getBalance = typeof opts.getBalance === 'function' ? opts.getBalance : null;
  const defaultFareTable = isRecord(opts.fareTable) ? opts.fareTable : null;
  const maglevOpts = isRecord(opts.maglevOptions) ? opts.maglevOptions : {};
  const railOpts = isRecord(opts.railOptions) ? opts.railOptions : {};

  // Unified scene group (0 point lights, 0 animation loops)
  const group = new THREE.Group();
  group.name = typeof opts.name === 'string' && opts.name ? opts.name : 'intercity-rail-bridge';
  group.userData = {
    renderDomain: 'world-portal',
    bridge: 'intercity-rail',
    airportIata: 'CSX',
    airportIcao: 'ZGHA',
  };
  if (parent) {
    parent.add(group);
  }

  // East-edge Huanghua Airport (CSX/ZGHA) portal & FIDS board
  const portal = createAirportEdgePortal(resolvePortalOptions(opts.portalOptions, transitData));
  group.add(portal.root);

  // Changsha Maglev Express 3-car voxel trainset (owned & disposed by maglevSession)
  const maglevModel = opts.maglevModel === false
    ? null
    : (isRecord(opts.maglevModel) ? opts.maglevModel : createMaglevVoxel({ cars: 3 }));

  let disposed = false;
  let activeMode = null; // 'maglev' | 'rail' | null
  let tripTransitionLock = false;
  let lastClockHour = 12;
  let lastWeather = 'clear';
  let lastFlightBoard = portal.update(lastClockHour, lastWeather) || [];
  let lastUpdatedAt = now();
  let totalRailTrips = 0;

  // Maglev ride session with 1:1 Changsha real fares (10 / 20 CNY)
  const maglevSession = createMaglevRideSession({
    ...maglevOpts,
    transitData,
    model: maglevModel,
    scene: group,
    cruiseSpeedMps: isFiniteNum(opts.cruiseSpeedMps) ? opts.cruiseSpeedMps : maglevOpts.cruiseSpeedMps,
    portalTransitionSeconds: isFiniteNum(opts.portalTransitionSeconds)
      ? opts.portalTransitionSeconds
      : maglevOpts.portalTransitionSeconds,
    onSettle: async (payload) => {
      if (!onDebitFare) {
        return {
          ok: true,
          mode: 'maglev',
          currency: 'CNY',
          amount: payload.amountYuan,
          fareYuan: payload.amountYuan,
          timestamp: now(),
        };
      }
      return onDebitFare({
        mode: 'maglev',
        service: 'maglev',
        currency: 'CNY',
        amount: payload.amountYuan,
        fareYuan: payload.amountYuan,
        settlementId: payload.settlementId,
        tripSeq: payload.tripSeq,
        fromStationId: payload.fromStationId,
        toStationId: payload.toStationId,
        direction: payload.direction,
        timestamp: now(),
      });
    },
  });

  // Intercity rail ride session with idempotent settlement
  const railSession = createRailRideSession({
    ...railOpts,
    network: railNetwork,
    fareTable: defaultFareTable ?? railOpts.fareTable ?? null,
    debitFare: onDebitFare
      ? (payload) => onDebitFare({
        mode: 'rail',
        service: 'intercity',
        ...payload,
        timestamp: now(),
      })
      : undefined,
  });

  function isNightHour(hour) {
    const h = normalizeClockHour(hour);
    return h < 6 || h >= 19;
  }

  function resolveActivePose() {
    if (activeMode === 'maglev') {
      const m = maglevSession.getSnapshot();
      if (m && m.position) {
        return Object.freeze({
          mode: 'maglev',
          x: m.position.x,
          y: m.position.y,
          z: m.position.z,
          yaw: m.yaw,
          status: m.status,
        });
      }
    }
    if (activeMode === 'rail') {
      const r = railSession.getSnapshot();
      if (r && r.pose) {
        return Object.freeze({
          mode: 'rail',
          x: r.pose.x,
          y: r.pose.y,
          z: r.pose.z,
          yaw: r.pose.yaw,
          status: r.state,
        });
      }
    }
    return null;
  }

  function getSnapshot() {
    const maglevSnap = maglevSession.getSnapshot();
    const railSnap = railSession.getSnapshot();
    const night = isNightHour(lastClockHour);
    return Object.freeze({
      disposed,
      activeMode,
      clockHour: lastClockHour,
      weather: lastWeather,
      isNight: night,
      activePose: resolveActivePose(),
      portal: Object.freeze({
        sourceTag: portal.sourceTag,
        airportIata: 'CSX',
        airportIcao: 'ZGHA',
        position: Object.freeze({
          x: portal.root.position.x,
          y: portal.root.position.y,
          z: portal.root.position.z,
        }),
        flightProducts: portal.flightProducts,
        canPurchaseFlight: portal.canPurchaseFlight(),
        flightBoard: lastFlightBoard,
        disposed: portal.isDisposed(),
      }),
      maglev: maglevSnap,
      rail: railSnap,
      stats: Object.freeze({
        totalMaglevTrips: maglevSnap.tripCount,
        totalMaglevPaidYuan: maglevSnap.totalPaidYuan,
        totalRailTrips,
        lastUpdatedAt,
      }),
    });
  }

  async function startMaglevTrip(params = {}) {
    if (disposed) {
      return Object.freeze({ ok: false, mode: 'maglev', code: 'bridge-disposed' });
    }
    if (!isRecord(params)) {
      return Object.freeze({ ok: false, mode: 'maglev', code: 'INVALID_MAGLEV_REQUEST' });
    }
    if (tripTransitionLock) {
      return Object.freeze({
        ok: false,
        mode: 'maglev',
        code: 'trip-in-progress',
        reason: 'trip-in-progress',
        snapshot: getSnapshot(),
      });
    }
    if (activeMode === 'rail' && railSession.getState() !== 'idle') {
      return Object.freeze({
        ok: false,
        mode: 'maglev',
        code: 'another-trip-active',
        activeMode: 'rail',
      });
    }

    tripTransitionLock = true;
    try {
      const fromStationId = typeof params.fromStationId === 'string'
        ? params.fromStationId
        : (typeof params.from === 'string' ? params.from : undefined);
      const toStationId = typeof params.toStationId === 'string'
        ? params.toStationId
        : (typeof params.to === 'string' ? params.to : undefined);

      const hasExplicitBalance = Object.hasOwn(params, 'balance');
      let effectiveBalance;
      if (hasExplicitBalance) {
        effectiveBalance = params.balance;
      } else if (getBalance) {
        effectiveBalance = getBalance();
      } else {
        effectiveBalance = Number.MAX_SAFE_INTEGER;
      }

      const night = Object.hasOwn(params, 'night') ? Boolean(params.night) : isNightHour(lastClockHour);
      const currentStatus = maglevSession.getSnapshot().status;
      const isPortalReturn = currentStatus === 'arrivedPortal';

      const ticketRes = isPortalReturn
        ? maglevSession.requestReturnTrip({
          toStationId: toStationId ?? 'maglev-south',
          balance: effectiveBalance,
          night,
        })
        : maglevSession.buyTicket({
          fromStationId,
          toStationId,
          balance: effectiveBalance,
          night,
        });

      if (!ticketRes.ok) {
        return Object.freeze({
          ok: false,
          mode: 'maglev',
          code: ticketRes.code,
          snapshot: getSnapshot(),
        });
      }

      let settlementRes = null;
      if (params.settle !== false) {
        settlementRes = await maglevSession.settle();
        if (!settlementRes.ok) {
          return Object.freeze({
            ok: false,
            mode: 'maglev',
            code: settlementRes.code || 'MAGLEV_SETTLEMENT_FAILED',
            settlementError: settlementRes.code || 'MAGLEV_SETTLEMENT_FAILED',
            ride: maglevSession.getSnapshot(),
            snapshot: getSnapshot(),
          });
        }
      }

      if (params.autoBoard !== false) {
        const boardRes = maglevSession.board();
        if (!boardRes.ok) {
          return Object.freeze({
            ok: false,
            mode: 'maglev',
            code: boardRes.code,
            snapshot: getSnapshot(),
          });
        }
        const departRes = maglevSession.depart();
        if (!departRes.ok) {
          return Object.freeze({
            ok: false,
            mode: 'maglev',
            code: departRes.code,
            snapshot: getSnapshot(),
          });
        }
      }

      activeMode = 'maglev';
      lastUpdatedAt = now();
      const ride = maglevSession.getSnapshot();
      return Object.freeze({
        ok: true,
        mode: 'maglev',
        code: 'ok',
        fareYuan: ride.fareYuan,
        ride,
        settlement: settlementRes?.settlement ?? ride.settlement,
        snapshot: getSnapshot(),
      });
    } finally {
      tripTransitionLock = false;
    }
  }

  async function startRailTrip(params = {}) {
    if (disposed) {
      return Object.freeze({ ok: false, mode: 'rail', code: 'bridge-disposed' });
    }
    if (!isRecord(params)) {
      return Object.freeze({ ok: false, mode: 'rail', code: 'invalid-params' });
    }
    if (tripTransitionLock) {
      return Object.freeze({
        ok: false,
        mode: 'rail',
        code: 'trip-in-progress',
        reason: 'trip-in-progress',
        snapshot: getSnapshot(),
      });
    }
    if (activeMode === 'maglev' && maglevSession.getSnapshot().status !== 'idle') {
      return Object.freeze({
        ok: false,
        mode: 'rail',
        code: 'another-trip-active',
        activeMode: 'maglev',
      });
    }

    tripTransitionLock = true;
    try {
      const beginParams = {
        lineId: params.lineId,
        fromStationId: params.fromStationId ?? params.from,
        toStationId: params.toStationId ?? params.to,
        operationId: params.operationId,
        ticketId: params.ticketId,
        fareTable: isRecord(params.fareTable) ? params.fareTable : defaultFareTable,
      };

      const beginRes = railSession.begin(beginParams);
      if (!beginRes.ok) {
        return Object.freeze({
          ok: false,
          mode: 'rail',
          code: beginRes.code,
          verified: beginRes.verified,
          sellable: beginRes.sellable,
          snapshot: getSnapshot(),
        });
      }

      let finalRes = beginRes;
      if (beginRes.pending && beginRes.promise) {
        finalRes = await beginRes.promise;
        if (!finalRes.ok) {
          return Object.freeze({
            ok: false,
            mode: 'rail',
            code: finalRes.code,
            settlementError: finalRes.settlementError ?? railSession.getSnapshot().settlementError,
            snapshot: getSnapshot(),
          });
        }
      }

      if (params.autoBoard !== false && railSession.getState() === 'ticketed') {
        const g = railSession.gateIn();
        if (!g.ok) return Object.freeze({ ok: false, mode: 'rail', code: g.code, snapshot: getSnapshot() });
        const p = railSession.enterPlatform();
        if (!p.ok) return Object.freeze({ ok: false, mode: 'rail', code: p.code, snapshot: getSnapshot() });
        const b = railSession.board();
        if (!b.ok) return Object.freeze({ ok: false, mode: 'rail', code: b.code, snapshot: getSnapshot() });
        if (params.autoDepart !== false) {
          const d = railSession.depart();
          if (!d.ok) return Object.freeze({ ok: false, mode: 'rail', code: d.code, snapshot: getSnapshot() });
        }
      }

      if (!finalRes.idempotent) {
        totalRailTrips += 1;
      }
      activeMode = 'rail';
      lastUpdatedAt = now();
      const railSnap = railSession.getSnapshot();
      return Object.freeze({
        ok: true,
        mode: 'rail',
        code: 'ok',
        idempotent: Boolean(finalRes.idempotent),
        state: railSnap.state,
        ticket: railSnap.ticket,
        receipt: railSnap.receipt,
        snapshot: getSnapshot(),
      });
    } finally {
      tripTransitionLock = false;
    }
  }

  function step(dtSec = 0, env = {}) {
    if (disposed) return getSnapshot();
    const safeDt = isFiniteNum(dtSec) && dtSec > 0 ? dtSec : 0;
    const envObj = isRecord(env) ? env : {};
    if (Object.hasOwn(envObj, 'clockHour')) {
      lastClockHour = normalizeClockHour(envObj.clockHour);
    }
    if (Object.hasOwn(envObj, 'weather')) {
      lastWeather = normalizeWeather(envObj.weather);
    }

    const night = isNightHour(lastClockHour);
    lastFlightBoard = portal.update(lastClockHour, lastWeather) || lastFlightBoard;

    if (activeMode === 'maglev') {
      maglevSession.step(safeDt, { night });
    } else if (activeMode === 'rail') {
      railSession.update(safeDt);
    }

    lastUpdatedAt = now();
    return getSnapshot();
  }

  function alight() {
    if (disposed) {
      return Object.freeze({ ok: false, code: 'bridge-disposed' });
    }
    if (activeMode === 'maglev') {
      const res = maglevSession.finishRide();
      if (!res.ok) {
        return Object.freeze({
          ok: false,
          mode: 'maglev',
          code: res.code,
          snapshot: getSnapshot(),
        });
      }
      activeMode = null;
      lastUpdatedAt = now();
      return Object.freeze({
        ok: true,
        mode: 'maglev',
        code: 'ok',
        ride: res.ride,
        snapshot: getSnapshot(),
      });
    }

    if (activeMode === 'rail') {
      const alightRes = railSession.alight();
      if (!alightRes.ok) {
        return Object.freeze({
          ok: false,
          mode: 'rail',
          code: alightRes.code,
          snapshot: getSnapshot(),
        });
      }
      const finishRes = railSession.finish();
      if (!finishRes.ok) {
        return Object.freeze({
          ok: false,
          mode: 'rail',
          code: finishRes.code,
          snapshot: getSnapshot(),
        });
      }
      activeMode = null;
      lastUpdatedAt = now();
      return Object.freeze({
        ok: true,
        mode: 'rail',
        code: 'ok',
        alightedStop: alightRes.alightedStop,
        earlyAlight: alightRes.earlyAlight,
        pose: alightRes.pose,
        ticket: alightRes.ticket,
        receipt: alightRes.receipt,
        snapshot: getSnapshot(),
      });
    }

    return Object.freeze({ ok: false, code: 'no-active-trip', snapshot: getSnapshot() });
  }

  function quoteRailFare(fromStationId, toStationId, quoteOpts = {}) {
    if (!railNetwork) {
      return Object.freeze({ ok: false, code: 'invalid-rail-network', verified: false, sellable: false });
    }
    const qOpts = isRecord(quoteOpts) ? { ...quoteOpts } : {};
    if (!qOpts.fareTable && defaultFareTable) {
      qOpts.fareTable = defaultFareTable;
    }
    return railNetwork.quoteFare(fromStationId, toStationId, qOpts);
  }

  function dispose() {
    if (disposed) return Object.freeze({ ok: true, alreadyDisposed: true });
    disposed = true;
    activeMode = null;
    maglevSession.dispose();
    railSession.dispose();
    portal.dispose();
    group.parent?.remove(group);
    return Object.freeze({ ok: true, alreadyDisposed: false });
  }

  return Object.freeze({
    group,
    portal,
    maglevSession,
    railSession,
    startMaglevTrip,
    startRailTrip,
    step,
    update: step,
    alight,
    quoteMaglevFare,
    quoteRailFare,
    getSnapshot,
    isDisposed: () => disposed,
    dispose,
  });
}
