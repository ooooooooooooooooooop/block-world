import * as THREE from 'three';
import { createAirTrafficScheduler } from './air-traffic.mjs';
import { createAircraftVoxel } from './aircraft-voxel.mjs';
import { createRailAmbientScheduler, loadRailNetwork } from './rail-network.mjs';
import { createVoxelRailTrain } from './rail-train-voxel.mjs';
import { createRailViaductKit } from './rail-viaduct-kit.mjs';
import { createMaglevVoxel } from './maglev-voxel.mjs';

/**
 * Unified ambient transit rendering bridge for Block Changsha:
 * - Huanghua Airport (CSX/ZGHA) east-side approach/departure/overflight airliners
 * - Changsha HSR & intercity EMU trains + elevated viaduct/catenary InstancedMesh kit
 * - Changsha Maglev Express 3-car trainset along real OSM in-bounds alignment
 *
 * All 3D models and viaduct instanced meshes are pooled/created at startup and toggled
 * via `.visible` (zero geometry/material allocations in `update()`).
 * Zero point lights, zero independent animation loop, idempotent `dispose()`.
 */

const VALID_QUALITIES = new Set(['low', 'medium', 'high', 'ultra']);
const DEFAULT_MAGLEV_SPEED_MPS = 140 / 3.6; // ~38.89 m/s (OSM maxspeed=140 km/h)
const DEFAULT_MAGLEV_ELEVATION_Y = 12;
const DEFAULT_MAGLEV_DWELL_SEC = 18;

// Verbatim OSM-mapped active runways from data/transit/air-maglev-changsha.json (CSX / ZGHA)
const DEFAULT_OSM_RUNWAYS = Object.freeze([
  Object.freeze({
    id: 'rwy-18R-36L',
    ref: '18R/36L',
    osmType: 'way',
    osmId: 412477302,
    sourceTag: 'osm-mapped',
    lengthMeters: 3200.0,
    widthMeters: 45.0,
    construction: false,
    active: true,
    azimuthDeg: 176.87,
    center: Object.freeze({ world: Object.freeze({ x: 21519.859, z: 913.134 }) }),
  }),
  Object.freeze({
    id: 'rwy-18L-36R',
    ref: '18L/36R',
    osmType: 'way',
    osmId: 472230121,
    sourceTag: 'osm-mapped',
    lengthMeters: 3800.0,
    widthMeters: 60.0,
    construction: false,
    active: true,
    azimuthDeg: 176.86,
    center: Object.freeze({ world: Object.freeze({ x: 21899.988, z: 891.229 }) }),
  }),
]);

// Verbatim OSM-mapped Changsha Maglev Express in-bounds track from data/transit/air-maglev-changsha.json
const DEFAULT_OSM_MAGLEV_POINTS = Object.freeze([
  Object.freeze({ x: 6025.811, y: DEFAULT_MAGLEV_ELEVATION_Y, z: 5270.758 }),
  Object.freeze({ x: 5987.201, y: DEFAULT_MAGLEV_ELEVATION_Y, z: 4854.888 }),
  Object.freeze({ x: 6002.782, y: DEFAULT_MAGLEV_ELEVATION_Y, z: 4495.172 }),
  Object.freeze({ x: 6666.709, y: DEFAULT_MAGLEV_ELEVATION_Y, z: 4424.119 }),
  Object.freeze({ x: 7815.033, y: DEFAULT_MAGLEV_ELEVATION_Y, z: 4343.725 }),
  Object.freeze({ x: 9683.633, y: DEFAULT_MAGLEV_ELEVATION_Y, z: 4215.183 }),
  Object.freeze({ x: 10337.457, y: DEFAULT_MAGLEV_ELEVATION_Y, z: 4198.536 }),
]);

// Verbatim OSM-mapped Changsha rail subset from data/transit/rail-changsha.json
const DEFAULT_OSM_RAIL_DATA = Object.freeze({
  schema: 'changsha-transit/v1',
  kind: 'rail',
  origin: Object.freeze({ lon: 113.0, lat: 28.2 }),
  stations: Object.freeze([
    Object.freeze({
      id: 'rail-station-317113112',
      osmId: 317113112,
      name: '长沙',
      nameEn: 'Changsha',
      railway: 'station',
      services: Object.freeze(['conventional', 'intercity']),
      lineIds: Object.freeze(['rail-intercity-rel-6824013']),
      inBounds: true,
      position: Object.freeze({ x: 866.54, z: 316.56 }),
    }),
    Object.freeze({
      id: 'rail-station-2803078099',
      osmId: 2803078099,
      name: '长沙南',
      nameEn: 'Changsha South',
      railway: 'station',
      services: Object.freeze(['conventional', 'high-speed']),
      lineIds: Object.freeze(['rail-high-speed-rel-12265072']),
      inBounds: true,
      position: Object.freeze({ x: 5868.14, z: 5551.06 }),
    }),
  ]),
  lines: Object.freeze([
    Object.freeze({
      id: 'rail-high-speed-rel-12265072',
      osmRelationId: 12265072,
      name: '京广高速线',
      service: 'high-speed',
      maxSpeedKmh: 300,
      sellable: false,
      stops: Object.freeze([
        Object.freeze({ stationId: 'rail-station-2803078099', osmId: 2803078099, name: '长沙南', distanceMeters: 19300, inBounds: true }),
      ]),
      polyline: Object.freeze([
        Object.freeze([7165.7, -13662.31]),
        Object.freeze([6586.4, -8523.3]),
        Object.freeze([6162.32, -2234.32]),
        Object.freeze([5710.56, 4495.37]),
        Object.freeze([5902.47, 10097.08]),
        Object.freeze([5246.19, 13461.07]),
        Object.freeze([4561.62, 17222.33]),
        Object.freeze([4282.18, 23570.68]),
      ]),
    }),
    Object.freeze({
      id: 'rail-intercity-rel-6824013',
      osmRelationId: 6824013,
      name: '长株城际线',
      service: 'intercity',
      maxSpeedKmh: 160,
      sellable: true,
      stops: Object.freeze([
        Object.freeze({ stationId: 'rail-station-317113112', osmId: 317113112, name: '长沙', distanceMeters: 450, inBounds: true }),
      ]),
      polyline: Object.freeze([
        Object.freeze([940.41, -124.04]),
        Object.freeze([1832.96, 5439.26]),
        Object.freeze([2648.45, 8407.29]),
        Object.freeze([-114.22, 11909.04]),
        Object.freeze([-1450.54, 14014.51]),
        Object.freeze([-882.6, 16203.69]),
        Object.freeze([-1010.99, 20352.54]),
        Object.freeze([488.26, 23570.68]),
      ]),
    }),
  ]),
  viaductSegments: Object.freeze([
    Object.freeze({
      id: 'rail-high-speed-rel-10627959-viaduct-way-468813376',
      lineId: 'rail-high-speed-rel-10627959',
      lineName: '沪昆高速线',
      service: 'high-speed',
      osmWayId: 468813376,
      lengthMeters: 755.05,
      points: Object.freeze([
        Object.freeze([6100.73, 8040.29]),
        Object.freeze([6058.16, 7772.49]),
        Object.freeze([6001.07, 7449.83]),
        Object.freeze([5977.08, 7295.48]),
      ]),
    }),
    Object.freeze({
      id: 'rail-high-speed-rel-10627959-viaduct-way-468813379',
      lineId: 'rail-high-speed-rel-10627959',
      lineName: '沪昆高速线',
      service: 'high-speed',
      osmWayId: 468813379,
      lengthMeters: 415.49,
      points: Object.freeze([
        Object.freeze([5401.54, 14529.89]),
        Object.freeze([5426.9, 14115.18]),
      ]),
    }),
  ]),
});

const AIRCRAFT_LIVERIES = Object.freeze([0xc93038, 0x1e5aa8, 0xd97a26, 0x2a7a5c]);

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function finiteOr(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

function normalizeQuality(tier, fallback = 'high') {
  if (typeof tier !== 'string') return fallback;
  const key = tier.trim().toLowerCase();
  return VALID_QUALITIES.has(key) ? key : fallback;
}

function normalizeHour(hour) {
  const n = Number(hour);
  if (!Number.isFinite(n)) return 12;
  return ((n % 24) + 24) % 24;
}

function extractMaglevTrack(airMaglevData) {
  const rawPoints = airMaglevData?.maglev?.track?.points;
  const boundary = airMaglevData?.maglev?.track?.worldEntryBoundary;
  if (Array.isArray(rawPoints) && rawPoints.length > 0) {
    const pts = [];
    for (const p of rawPoints) {
      if (
        isRecord(p)
        && !p.outOfBounds
        && isRecord(p.world)
        && Number.isFinite(p.world.x)
        && Number.isFinite(p.world.z)
      ) {
        pts.push({ x: p.world.x, y: DEFAULT_MAGLEV_ELEVATION_Y, z: p.world.z });
      }
    }
    if (isRecord(boundary) && Number.isFinite(boundary.x) && Number.isFinite(boundary.z)) {
      const last = pts[pts.length - 1];
      if (!last || Math.hypot(boundary.x - last.x, boundary.z - last.z) > 0.5) {
        pts.push({ x: boundary.x, y: DEFAULT_MAGLEV_ELEVATION_Y, z: boundary.z });
      }
    }
    if (pts.length >= 2) return pts;
  }
  return DEFAULT_OSM_MAGLEV_POINTS.map(p => ({ x: p.x, y: p.y, z: p.z }));
}

function buildPolylineCumulative(points) {
  const cumulative = [0];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z);
    cumulative.push(total);
  }
  return { cumulative, total };
}

function sampleMaglevPose(points, cumulative, totalLength, distanceMeters, outPose) {
  const clamped = Math.max(0, Math.min(totalLength, distanceMeters));
  let lo = 0;
  let hi = cumulative.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cumulative[mid] <= clamped) lo = mid;
    else hi = mid;
  }
  const segStart = cumulative[lo];
  const segEnd = cumulative[lo + 1];
  const segLen = Math.max(1e-6, segEnd - segStart);
  const t = Math.max(0, Math.min(1, (clamped - segStart) / segLen));
  const a = points[lo];
  const b = points[lo + 1];
  outPose.x = a.x + (b.x - a.x) * t;
  outPose.y = a.y + (b.y - a.y) * t;
  outPose.z = a.z + (b.z - a.z) * t;
  // Front nose of createMaglevVoxel points along -Z, so yaw faces a -> b
  outPose.yaw = Math.atan2(a.x - b.x, a.z - b.z);
  return outPose;
}

function distanceSqXZ(ax, az, bx, bz) {
  const dx = ax - bx;
  const dz = az - bz;
  return dx * dx + dz * dz;
}

/**
 * Create unified ambient transit bridge (aircraft + HSR/intercity trains + viaduct + maglev).
 */
export function createWorldAmbientTransitBridge({
  parent = null,
  maxAircraft = 3,
  maxTrains = 2,
  enableMaglev = true,
  enableViaduct = true,
  airMaglevData = null,
  railData = null,
  railNetwork: providedRailNetwork = null,
  sampleGroundY = null,
  seed = 20261214,
  quality = 'high',
} = {}) {
  const safeMaxAircraft = clampInt(maxAircraft, 0, 12, 3);
  const safeMaxTrains = clampInt(maxTrains, 0, 12, 2);
  const maglevEnabled = Boolean(enableMaglev);
  const viaductEnabled = Boolean(enableViaduct);

  const group = new THREE.Group();
  group.name = 'world-ambient-transit-bridge';
  group.matrixAutoUpdate = false;
  group.updateMatrix();
  group.userData = {
    renderDomain: 'ambient-transit',
    pointLights: 0,
  };
  if (parent && typeof parent.add === 'function') {
    parent.add(group);
  }

  // 1. Air traffic scheduler + pooled voxel airliners (real OSM Huanghua Airport runways)
  const runways = Array.isArray(airMaglevData?.airport?.runways) && airMaglevData.airport.runways.length > 0
    ? airMaglevData.airport.runways
    : DEFAULT_OSM_RUNWAYS;
  const airScheduler = createAirTrafficScheduler({ runways, seed });

  const baseAmbientUpdateMatrixWorld = THREE.Object3D.prototype.updateMatrixWorld;
  const freezeStaticChildren = (root, skipPredicate = null) => {
    root.traverse((obj) => {
      if (obj === root) return;
      if (skipPredicate && skipPredicate(obj)) return;
      obj.updateMatrix();
      obj.matrixAutoUpdate = false;
    });
  };
  const aircraftPool = [];
  for (let i = 0; i < safeMaxAircraft; i++) {
    const voxel = createAircraftVoxel({
      name: `ambient-aircraft-${i}`,
      liveryColor: AIRCRAFT_LIVERIES[i % AIRCRAFT_LIVERIES.length],
    });
    freezeStaticChildren(voxel.root, (obj) => /contrail/i.test(obj.name));
    voxel.root.visible = false;
    group.add(voxel.root);
    aircraftPool.push({
      voxel,
      scratchState: {
        position: { x: 0, y: 0, z: 0 },
        headingDeg: 0,
        pitchDeg: 0,
        lights: null,
        contrail: null,
      },
    });
  }

  // 2. Rail network + ambient scheduler + pooled EMU trains + static instanced viaduct kit
  const railNetwork = (isRecord(providedRailNetwork) && providedRailNetwork.valid === true)
    ? providedRailNetwork
    : loadRailNetwork(isRecord(railData) ? railData : DEFAULT_OSM_RAIL_DATA);
  const railScheduler = createRailAmbientScheduler({
    network: railNetwork,
    seed: seed + 3,
  });

  const trainPool = [];
  const trainServices = ['high-speed', 'intercity'];
  for (let i = 0; i < safeMaxTrains; i++) {
    const service = trainServices[i % trainServices.length];
    const voxel = createVoxelRailTrain({ service, carCount: 4 });
    freezeStaticChildren(voxel.root);
    voxel.root.visible = false;
    group.add(voxel.root);
    trainPool.push({
      service,
      voxel,
      scratchPose: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0 },
    });
  }

  let viaductKit = null;
  if (viaductEnabled && railNetwork.valid && railNetwork.viaductSegments.length > 0) {
    viaductKit = createRailViaductKit({
      segments: railNetwork.viaductSegments,
      sampleGroundY: typeof sampleGroundY === 'function' ? sampleGroundY : null,
    });
    viaductKit.root.traverse((obj) => {
      obj.updateMatrix();
      obj.matrixAutoUpdate = false;
    });
    viaductKit.root.updateMatrixWorld = function (force) {
      if (!force && !this.matrixWorldNeedsUpdate) return;
      baseAmbientUpdateMatrixWorld.call(this, true);
    };
    group.add(viaductKit.root);
  }

  // 3. Changsha Maglev Express pooled 3-car trainset along real OSM track
  const maglevPoints = extractMaglevTrack(airMaglevData);
  const maglevGeom = buildPolylineCumulative(maglevPoints);
  const maglevOneWaySec = Math.max(10, maglevGeom.total / DEFAULT_MAGLEV_SPEED_MPS);
  const maglevCycleSec = (maglevOneWaySec + DEFAULT_MAGLEV_DWELL_SEC) * 2;
  const maglevVoxel = maglevEnabled
    ? createMaglevVoxel({ name: 'ambient-maglev-express', cars: 3 })
    : null;
  if (maglevVoxel) {
    freezeStaticChildren(maglevVoxel.root);
    maglevVoxel.root.visible = false;
    group.add(maglevVoxel.root);
  }
  const maglevPoseScratch = { x: 0, y: DEFAULT_MAGLEV_ELEVATION_Y, z: 0, yaw: 0 };
  const maglevStateScratch = { night: false, direction: 'outbound' };

  // State
  let currentQuality = normalizeQuality(quality, 'high');
  let lastEnabled = true;
  let lastOriginX = 0;
  let lastOriginZ = 0;
  let elapsedSec = 0;
  let activeAircraftCount = 0;
  let activeTrainCount = 0;
  let activeMaglevCount = 0;
  let disposed = false;

  if (currentQuality === 'low') {
    group.visible = false;
  }

  function getQualityCaps(tier) {
    if (tier === 'low') {
      return { aircraft: 0, trains: 0, maglev: false, viaduct: false };
    }
    if (tier === 'medium') {
      return {
        aircraft: Math.min(safeMaxAircraft, 2),
        trains: Math.min(safeMaxTrains, 1),
        maglev: maglevEnabled,
        viaduct: viaductEnabled,
      };
    }
    return {
      aircraft: safeMaxAircraft,
      trains: safeMaxTrains,
      maglev: maglevEnabled,
      viaduct: viaductEnabled,
    };
  }

  function setQuality(tier) {
    if (disposed) return currentQuality;
    currentQuality = normalizeQuality(tier, currentQuality);
    if (currentQuality === 'low' || !lastEnabled) {
      group.visible = false;
      activeAircraftCount = 0;
      activeTrainCount = 0;
      activeMaglevCount = 0;
    } else {
      group.visible = true;
    }
    return currentQuality;
  }

  function update(dtSec = 0, options = {}) {
    if (disposed) return;
    const opts = isRecord(options) ? options : {};
    const enabled = opts.enabled !== false;
    lastEnabled = enabled;

    // Fast-path zero-overhead exit when disabled or on low quality tier
    if (!enabled || currentQuality === 'low') {
      group.visible = false;
      activeAircraftCount = 0;
      activeTrainCount = 0;
      activeMaglevCount = 0;
      return;
    }

    const safeDt = Number.isFinite(Number(dtSec)) && Number(dtSec) > 0
      ? Math.min(Number(dtSec), 10)
      : 0;
    const hour = normalizeHour(opts.hour);
    const weather = opts.weather ?? 'clear';
    const originX = finiteOr(opts.renderOriginX, 0);
    const originZ = finiteOr(opts.renderOriginZ, 0);
    const cameraPos = isRecord(opts.cameraPos)
      && Number.isFinite(opts.cameraPos.x)
      && Number.isFinite(opts.cameraPos.z)
      ? opts.cameraPos
      : null;

    lastOriginX = originX;
    lastOriginZ = originZ;
    elapsedSec += safeDt;
    group.visible = true;

    const caps = getQualityCaps(currentQuality);

    // Shift static instanced viaduct kit by floating render origin (zero matrix rebuilds)
    if (viaductKit) {
      viaductKit.root.visible = caps.viaduct;
      const targetX = -originX;
      const targetZ = -originZ;
      if (viaductKit.root.position.x !== targetX || viaductKit.root.position.z !== targetZ) {
        viaductKit.root.position.set(targetX, 0, targetZ);
        viaductKit.root.updateMatrix();
      }
    }

    // 1. Update pooled airliners
    const flights = caps.aircraft > 0 ? airScheduler.update(safeDt, hour, weather) : [];
    let orderedFlights = flights;
    if (cameraPos && flights.length > caps.aircraft) {
      orderedFlights = flights.slice().sort(
        (a, b) => distanceSqXZ(a.position.x, a.position.z, cameraPos.x, cameraPos.z)
          - distanceSqXZ(b.position.x, b.position.z, cameraPos.x, cameraPos.z),
      );
    }
    activeAircraftCount = 0;
    for (let i = 0; i < aircraftPool.length; i++) {
      const slot = aircraftPool[i];
      if (i < caps.aircraft && i < orderedFlights.length) {
        const f = orderedFlights[i];
        slot.scratchState.position.x = f.position.x - originX;
        slot.scratchState.position.y = f.position.y;
        slot.scratchState.position.z = f.position.z - originZ;
        slot.scratchState.headingDeg = f.headingDeg;
        slot.scratchState.pitchDeg = f.pitchDeg;
        slot.scratchState.lights = f.lights;
        slot.scratchState.contrail = f.contrail;
        slot.voxel.update(slot.scratchState);
        slot.voxel.root.visible = true;
        activeAircraftCount += 1;
      } else {
        slot.voxel.root.visible = false;
      }
    }

    // 2. Update pooled HSR / intercity trains
    const trainPoses = caps.trains > 0 ? railScheduler.update(safeDt, hour) : [];
    let orderedTrains = trainPoses;
    if (cameraPos && trainPoses.length > caps.trains) {
      orderedTrains = trainPoses.slice().sort(
        (a, b) => distanceSqXZ(a.x, a.z, cameraPos.x, cameraPos.z)
          - distanceSqXZ(b.x, b.z, cameraPos.x, cameraPos.z),
      );
    }

    const usedPoseIndices = new Set();
    activeTrainCount = 0;
    for (let i = 0; i < trainPool.length; i++) {
      const slot = trainPool[i];
      if (i >= caps.trains) {
        slot.voxel.root.visible = false;
        continue;
      }
      // Prefer matching service livery first, then fall back to any remaining active train
      let chosenIdx = -1;
      for (let j = 0; j < orderedTrains.length; j++) {
        if (!usedPoseIndices.has(j) && orderedTrains[j].service === slot.service) {
          chosenIdx = j;
          break;
        }
      }
      if (chosenIdx === -1) {
        for (let j = 0; j < orderedTrains.length; j++) {
          if (!usedPoseIndices.has(j)) {
            chosenIdx = j;
            break;
          }
        }
      }
      if (chosenIdx !== -1) {
        usedPoseIndices.add(chosenIdx);
        const p = orderedTrains[chosenIdx];
        slot.scratchPose.x = p.x - originX;
        slot.scratchPose.y = p.y;
        slot.scratchPose.z = p.z - originZ;
        slot.scratchPose.yaw = p.yaw;
        slot.scratchPose.pitch = p.pitch;
        slot.voxel.setPose(slot.scratchPose);
        slot.voxel.setCabinLights(p.cabinLightsOn ? 1.15 : 0.35);
        slot.voxel.root.visible = true;
        activeTrainCount += 1;
      } else {
        slot.voxel.root.visible = false;
      }
    }

    // 3. Update pooled Changsha Maglev Express
    activeMaglevCount = 0;
    if (maglevVoxel) {
      if (caps.maglev && maglevGeom.total > 1) {
        // Deterministic ping-pong along real OSM in-bounds alignment
        const simT = (hour * 3600 + elapsedSec) % maglevCycleSec;
        let distAlong = 0;
        let direction = 'outbound';
        if (simT <= maglevOneWaySec) {
          distAlong = simT * DEFAULT_MAGLEV_SPEED_MPS;
          direction = 'outbound';
        } else if (simT <= maglevOneWaySec + DEFAULT_MAGLEV_DWELL_SEC) {
          distAlong = maglevGeom.total;
          direction = 'outbound';
        } else if (simT <= maglevOneWaySec * 2 + DEFAULT_MAGLEV_DWELL_SEC) {
          const backT = simT - (maglevOneWaySec + DEFAULT_MAGLEV_DWELL_SEC);
          distAlong = Math.max(0, maglevGeom.total - backT * DEFAULT_MAGLEV_SPEED_MPS);
          direction = 'inbound';
        } else {
          distAlong = 0;
          direction = 'inbound';
        }

        sampleMaglevPose(maglevPoints, maglevGeom.cumulative, maglevGeom.total, distAlong, maglevPoseScratch);
        maglevVoxel.root.position.set(
          maglevPoseScratch.x - originX,
          maglevPoseScratch.y,
          maglevPoseScratch.z - originZ,
        );
        maglevVoxel.root.rotation.y = maglevPoseScratch.yaw;

        maglevStateScratch.night = hour < 6.5 || hour >= 18.5;
        maglevStateScratch.direction = direction;
        maglevVoxel.update(maglevStateScratch);
        maglevVoxel.root.visible = true;
        activeMaglevCount = 1;
      } else {
        maglevVoxel.root.visible = false;
      }
    }
  }

  function evidence() {
    return {
      quality: currentQuality,
      enabled: lastEnabled,
      visible: group.visible,
      disposed,
      renderOrigin: { x: lastOriginX, z: lastOriginZ },
      elapsedSec,
      pool: {
        maxAircraft: safeMaxAircraft,
        maxTrains: safeMaxTrains,
        enableMaglev: maglevEnabled,
        enableViaduct: viaductEnabled,
      },
      active: {
        aircraft: activeAircraftCount,
        trains: activeTrainCount,
        maglev: activeMaglevCount,
      },
      sources: {
        airTraffic: airScheduler.sourceTag,
        railSchedule: railScheduler.scheduleSource,
        railNetworkValid: railNetwork.valid,
        maglevSourceTag: 'osm-mapped',
        runwayCount: airScheduler.runwayCount,
        viaductCounts: viaductKit ? viaductKit.counts : null,
      },
      pointLights: 0,
      usesRaf: false,
    };
  }

  function dispose() {
    if (disposed) return { ok: true, alreadyDisposed: true };
    disposed = true;
    for (const slot of aircraftPool) {
      slot.voxel.dispose();
    }
    for (const slot of trainPool) {
      slot.voxel.dispose();
    }
    if (maglevVoxel) {
      maglevVoxel.dispose();
    }
    if (viaductKit) {
      viaductKit.dispose();
    }
    if (group.parent) {
      group.parent.remove(group);
    }
    group.clear();
    group.visible = false;
    activeAircraftCount = 0;
    activeTrainCount = 0;
    activeMaglevCount = 0;
    return { ok: true, alreadyDisposed: false };
  }

  return {
    group,
    update,
    setQuality,
    evidence,
    dispose,
  };
}
