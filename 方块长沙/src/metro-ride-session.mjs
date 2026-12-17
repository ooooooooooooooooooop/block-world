import * as THREE from 'three';
import { quoteMetroFare } from './metro-network.mjs';
import { resolveMetroLineColour } from './metro-train-voxel.mjs';

export const METRO_RIDE_STATES = Object.freeze([
  'idle',
  'entering',
  'onPlatform',
  'boarding',
  'riding',
  'dwelling',
  'alighting',
  'exited',
]);

const ENTERING_DURATION_S = 1.5;
const PLATFORM_WAIT_S = 1.5;
const BOARDING_DURATION_S = 1.2;
const DWELL_DURATION_S = 2.0;
const ALIGHTING_DURATION_S = 1.2;
const DEFAULT_TRAIN_SPEED_MPS = 22.0; // ~80 km/h Changsha Metro cruise speed

const fail = (code) => ({ ok: false, code });

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sampleGround(groundAt, x, z, fallbackY = 0) {
  if (typeof groundAt === 'function') {
    const y = groundAt(x, z);
    if (typeof y === 'number' && Number.isFinite(y)) return y;
  }
  return fallbackY;
}

/**
 * Build an authored-local metro car interior group (0 PointLight, 0 rAF).
 */
function buildAuthoredCarInterior(lineColour) {
  const group = new THREE.Group();
  group.name = 'metro-car-interior';
  group.userData.renderDomain = 'authored-local';

  const disposables = [];
  const floorMat = new THREE.MeshStandardMaterial({ color: 0x3b4249, roughness: 0.85 });
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xe9edf0, roughness: 0.55 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x2b6cb0, roughness: 0.65 });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e0, roughness: 0.3, metalness: 0.7 });
  const stripBgMat = new THREE.MeshStandardMaterial({ color: 0x1a202c, roughness: 0.4 });
  const stripGlowMat = new THREE.MeshBasicMaterial({ color: lineColour });
  const ceilingGlowMat = new THREE.MeshBasicMaterial({ color: 0xfff8e7 });
  disposables.push(floorMat, wallMat, seatMat, poleMat, stripBgMat, stripGlowMat, ceilingGlowMat);

  const add = (w, h, d, mat, x, y, z) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z);
    mesh.userData.renderDomain = 'authored-local';
    group.add(mesh);
    disposables.push(geo);
    return mesh;
  };

  // Floor, ceiling, end bulkheads
  add(2.6, 0.08, 18.6, floorMat, 0, 0.04, 0);
  add(2.5, 0.08, 18.6, wallMat, 0, 2.36, 0);
  add(1.6, 0.03, 17.8, ceilingGlowMat, 0, 2.31, 0);

  // Longitudinal benches & handrails on both sides
  for (const side of [-1, 1]) {
    add(0.46, 0.42, 14.0, seatMat, side * 1.02, 0.32, 0);
    add(0.06, 0.55, 14.0, wallMat, side * 1.24, 0.75, 0);
    // Overhead line-colour route LED strip above doors/windows
    add(0.04, 0.14, 15.0, stripBgMat, side * 1.22, 2.02, 0);
    add(0.05, 0.05, 14.6, stripGlowMat, side * 1.21, 2.02, 0);
  }

  // Vertical grab poles along center aisle
  for (const pz of [-6, -2, 2, 6]) {
    add(0.05, 2.28, 0.05, poleMat, 0, 1.18, pz);
  }

  // Route-stop indicator LEDs (up to 12)
  const stopIndicators = [];
  const ledGeo = new THREE.BoxGeometry(0.06, 0.06, 0.14);
  disposables.push(ledGeo);
  for (let i = 0; i < 12; i++) {
    const ledMat = new THREE.MeshBasicMaterial({ color: 0x4a5568 });
    disposables.push(ledMat);
    const led = new THREE.Mesh(ledGeo, ledMat);
    led.position.set(1.20, 2.02, -5.5 + i * 1.0);
    led.userData.renderDomain = 'authored-local';
    group.add(led);
    stopIndicators.push(ledMat);
  }

  function updateStrip(routeStrip) {
    if (!Array.isArray(routeStrip)) return;
    const count = Math.min(stopIndicators.length, routeStrip.length);
    for (let i = 0; i < stopIndicators.length; i++) {
      if (i >= count) {
        stopIndicators[i].color.setHex(0x2d3748);
        continue;
      }
      const st = routeStrip[i].state;
      if (st === 'current') stopIndicators[i].color.setHex(0x22c55e);
      else if (st === 'next') stopIndicators[i].color.setHex(0xfbbf24);
      else if (st === 'passed') stopIndicators[i].color.setHex(0x64748b);
      else stopIndicators[i].color.setHex(lineColour);
    }
  }

  function dispose() {
    group.removeFromParent();
    for (const d of disposables) d.dispose();
    disposables.length = 0;
    group.clear();
  }

  return { group, updateStrip, dispose };
}

export function createMetroRideSession(options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const network = opts.network ?? null;
  const onSettle = typeof opts.onSettle === 'function' ? opts.onSettle : null;
  const groundAt = typeof opts.groundAt === 'function' ? opts.groundAt : null;
  const scene = opts.scene && typeof opts.scene.add === 'function' ? opts.scene : null;
  const now = typeof opts.now === 'function' ? opts.now : () => 0;
  const trainSpeedMps = Number.isFinite(opts.trainSpeedMps) && opts.trainSpeedMps > 0
    ? opts.trainSpeedMps
    : DEFAULT_TRAIN_SPEED_MPS;

  let status = 'idle';
  let disposed = false;
  let phaseElapsed = 0;
  let route = null;
  let currentStopIndex = 0;
  let segmentProgressM = 0;
  let distanceMeters = 0;
  let doorOpen = 0;
  let position = { x: 0, y: 0, z: 0 };
  let yaw = 0;
  let interior = null;
  let settled = false;
  let settlement = null;
  let settlementKey = null;
  let tripCounter = 0;

  function activeLine() {
    if (!route || !network?.lines) return null;
    const edge = route.edges[Math.min(currentStopIndex, Math.max(0, route.edges.length - 1))];
    const lineId = edge?.lineId ?? network.stationGraph?.nodes?.[route.stationIds[0]]?.lineIds?.[0];
    return network.lines.find((l) => l.id === lineId) ?? network.lines[0] ?? null;
  }

  function stationNode(stationId) {
    return network?.stationGraph?.nodes?.[stationId] ?? null;
  }

  function buildRouteStrip() {
    if (!route) return [];
    return route.stationIds.map((sid, idx) => {
      const node = stationNode(sid);
      let state = 'upcoming';
      if (idx < currentStopIndex) state = 'passed';
      else if (idx === currentStopIndex) state = 'current';
      else if (idx === currentStopIndex + 1) state = 'next';
      return {
        stationId: sid,
        name: node?.name ?? sid,
        nameEn: node?.nameEn ?? sid,
        state,
      };
    });
  }

  function buildAnnouncement() {
    if (!route) return null;
    const line = activeLine();
    const curNode = stationNode(route.stationIds[currentStopIndex]);
    const nextIdx = Math.min(currentStopIndex + 1, route.stationIds.length - 1);
    const nextNode = stationNode(route.stationIds[nextIdx]);
    const isArriving = status === 'dwelling' || status === 'alighting' || currentStopIndex === route.stationIds.length - 1;

    const zh = isArriving
      ? `列车已到达${curNode?.name ?? ''}站，请从车门下车。`
      : `本次列车开往${stationNode(route.toStationId)?.name ?? ''}，下一站${nextNode?.name ?? ''}。`;
    const en = isArriving
      ? `We have arrived at ${curNode?.nameEn ?? ''}. Please mind the gap.`
      : `This train is bound for ${stationNode(route.toStationId)?.nameEn ?? ''}. Next station: ${nextNode?.nameEn ?? ''}.`;

    return {
      zh,
      en,
      lineName: line?.name ?? '',
      lineNameEn: line?.nameEn ?? '',
      currentStopName: curNode?.name ?? '',
      currentStopNameEn: curNode?.nameEn ?? '',
      nextStopName: nextNode?.name ?? '',
      nextStopNameEn: nextNode?.nameEn ?? '',
      isTransfer: Boolean(nextNode?.isTransfer),
    };
  }

  function syncPositionToStop(idx) {
    const node = stationNode(route.stationIds[idx]);
    if (!node) return;
    position = {
      x: node.x,
      y: sampleGround(groundAt, node.x, node.z, 0),
      z: node.z,
    };
    if (idx + 1 < route.stationIds.length) {
      const next = stationNode(route.stationIds[idx + 1]);
      if (next) yaw = Math.atan2(next.x - node.x, next.z - node.z);
    }
    if (interior) {
      interior.group.position.set(position.x, position.y, position.z);
      interior.group.rotation.y = yaw;
      interior.updateStrip(buildRouteStrip());
    }
  }

  function cleanupInterior() {
    if (interior) {
      interior.dispose();
      interior = null;
    }
  }

  function settleExit(chargeMinimumIfZero = true) {
    if (settled) return settlement;
    settled = true;
    const fareYuan = !chargeMinimumIfZero && distanceMeters === 0
      ? 0
      : (network?.quoteMetroFare?.(distanceMeters) ?? quoteMetroFare(distanceMeters) ?? 2);
    const payload = {
      settlementKey,
      fromStationId: route?.fromStationId ?? null,
      toStationId: route?.stationIds?.[currentStopIndex] ?? null,
      plannedToStationId: route?.toStationId ?? null,
      distanceMeters: Math.round(distanceMeters * 100) / 100,
      fareYuan,
      settledAt: now(),
    };
    if (onSettle) {
      const res = onSettle(payload);
      settlement = res !== undefined ? res : payload;
    } else {
      settlement = payload;
    }
    return settlement;
  }

  function snapshot() {
    const line = activeLine();
    const curId = route?.stationIds?.[currentStopIndex] ?? null;
    const nextId = route && currentStopIndex + 1 < route.stationIds.length
      ? route.stationIds[currentStopIndex + 1]
      : null;
    const fareYuan = status === 'idle'
      ? 0
      : (settled && settlement?.fareYuan !== undefined
          ? settlement.fareYuan
          : (network?.quoteMetroFare?.(distanceMeters) ?? quoteMetroFare(distanceMeters) ?? 2));

    return {
      status,
      lineId: line?.id ?? null,
      lineName: line?.name ?? null,
      lineNameEn: line?.nameEn ?? null,
      lineColour: line?.colour ?? null,
      fromStationId: route?.fromStationId ?? null,
      toStationId: route?.toStationId ?? null,
      currentStationId: curId,
      nextStationId: nextId,
      currentStopIndex,
      totalStops: route?.stationIds?.length ?? 0,
      position: { ...position },
      yaw,
      distanceMeters: Math.round(distanceMeters * 100) / 100,
      fareYuan,
      doorOpen,
      announcement: buildAnnouncement(),
      routeStrip: buildRouteStrip(),
      interiorDomain: interior ? 'authored-local' : null,
      settled,
      settlement,
    };
  }

  function begin(beginOpts = {}) {
    if (disposed) return fail('SESSION_DISPOSED');
    if (status !== 'idle') return fail('SESSION_ACTIVE');
    if (!isPlainObject(beginOpts)) return fail('INVALID_ARGUMENTS');
    if (!network || typeof network.shortestPath !== 'function' || !network.stationGraph?.nodes) {
      return fail('INVALID_NETWORK');
    }

    const { fromId, toId, balance } = beginOpts;
    if (typeof fromId !== 'string' || !fromId || typeof toId !== 'string' || !toId) {
      return fail('INVALID_STOP');
    }
    if (balance !== undefined && (!Number.isFinite(balance) || balance < 2)) {
      return fail('INSUFFICIENT_FUNDS');
    }

    const pathResult = network.shortestPath(fromId, toId);
    if (!pathResult || !Array.isArray(pathResult.stationIds) || pathResult.stationIds.length < 2) {
      return fail('ROUTE_NOT_FOUND');
    }

    tripCounter += 1;
    route = pathResult;
    currentStopIndex = 0;
    segmentProgressM = 0;
    distanceMeters = 0;
    phaseElapsed = 0;
    doorOpen = 0;
    settled = false;
    settlement = null;
    settlementKey = `metro:${tripCounter}:${route.fromStationId}->${route.toStationId}:${now()}`;

    const line = activeLine();
    const lineColour = resolveMetroLineColour(line?.id, line?.colour);
    interior = buildAuthoredCarInterior(lineColour);
    if (scene) scene.add(interior.group);

    syncPositionToStop(0);
    status = 'entering';
    return { ok: true, ride: snapshot() };
  }

  function finishExit() {
    const chargeFare = status !== 'entering';
    status = 'exited';
    doorOpen = 0;
    settleExit(chargeFare);
    cleanupInterior();
    return snapshot();
  }

  function enterBoardingOrDwelling(isDestination) {
    phaseElapsed = 0;
    doorOpen = 1;
    if (isDestination) {
      status = 'alighting';
    } else {
      status = 'dwelling';
    }
    syncPositionToStop(currentStopIndex);
  }

  function update(dt) {
    if (disposed || status === 'idle' || status === 'exited') return snapshot();
    if (typeof dt !== 'number' || !Number.isFinite(dt) || dt <= 0) return snapshot();

    let remaining = dt;
    while (remaining > 0 && status !== 'exited' && status !== 'idle') {
      if (status === 'entering') {
        const need = ENTERING_DURATION_S - phaseElapsed;
        if (remaining < need) {
          phaseElapsed += remaining;
          remaining = 0;
        } else {
          remaining -= need;
          phaseElapsed = 0;
          status = 'onPlatform';
        }
      } else if (status === 'onPlatform') {
        const need = PLATFORM_WAIT_S - phaseElapsed;
        if (remaining < need) {
          phaseElapsed += remaining;
          remaining = 0;
        } else {
          remaining -= need;
          phaseElapsed = 0;
          doorOpen = 1;
          status = 'boarding';
        }
      } else if (status === 'boarding') {
        const need = BOARDING_DURATION_S - phaseElapsed;
        if (remaining < need) {
          phaseElapsed += remaining;
          remaining = 0;
        } else {
          remaining -= need;
          phaseElapsed = 0;
          doorOpen = 0;
          segmentProgressM = 0;
          status = 'riding';
        }
      } else if (status === 'riding') {
        const edge = route.edges[currentStopIndex];
        if (!edge) {
          enterBoardingOrDwelling(true);
          continue;
        }
        const segLen = Math.max(1, edge.meters);
        const remDist = segLen - segmentProgressM;
        const stepDist = remaining * trainSpeedMps;
        if (stepDist < remDist) {
          segmentProgressM += stepDist;
          distanceMeters += stepDist;
          const frac = segmentProgressM / segLen;
          const fromNode = stationNode(route.stationIds[currentStopIndex]);
          const toNode = stationNode(route.stationIds[currentStopIndex + 1]);
          if (fromNode && toNode) {
            const wx = fromNode.x + (toNode.x - fromNode.x) * frac;
            const wz = fromNode.z + (toNode.z - fromNode.z) * frac;
            position = { x: wx, y: sampleGround(groundAt, wx, wz, 0), z: wz };
            yaw = Math.atan2(toNode.x - fromNode.x, toNode.z - fromNode.z);
            if (interior) {
              interior.group.position.set(position.x, position.y, position.z);
              interior.group.rotation.y = yaw;
            }
          }
          remaining = 0;
        } else {
          const timeUsed = remDist / trainSpeedMps;
          remaining -= timeUsed;
          distanceMeters += remDist;
          segmentProgressM = 0;
          currentStopIndex += 1;
          const atDestination = currentStopIndex >= route.stationIds.length - 1;
          enterBoardingOrDwelling(atDestination);
        }
      } else if (status === 'dwelling') {
        const need = DWELL_DURATION_S - phaseElapsed;
        if (remaining < need) {
          phaseElapsed += remaining;
          remaining = 0;
        } else {
          remaining -= need;
          phaseElapsed = 0;
          doorOpen = 0;
          segmentProgressM = 0;
          status = 'riding';
        }
      } else if (status === 'alighting') {
        const need = ALIGHTING_DURATION_S - phaseElapsed;
        if (remaining < need) {
          phaseElapsed += remaining;
          remaining = 0;
        } else {
          remaining = 0;
          finishExit();
        }
      }
    }

    return snapshot();
  }

  function skipToNextStop() {
    if (disposed || status === 'idle' || status === 'exited') return snapshot();
    if (status === 'entering' || status === 'onPlatform' || status === 'boarding') {
      phaseElapsed = 0;
      doorOpen = 0;
      status = 'riding';
    }
    if (status === 'dwelling') {
      phaseElapsed = 0;
      doorOpen = 0;
      status = 'riding';
    }
    if (status === 'riding') {
      const edge = route.edges[currentStopIndex];
      if (edge) {
        const remDist = Math.max(0, edge.meters - segmentProgressM);
        distanceMeters += remDist;
        segmentProgressM = 0;
        currentStopIndex += 1;
      }
      const atDestination = currentStopIndex >= route.stationIds.length - 1;
      enterBoardingOrDwelling(atDestination);
      return snapshot();
    }
    if (status === 'alighting') {
      return finishExit();
    }
    return snapshot();
  }

  function alight() {
    if (disposed || status === 'idle' || status === 'exited') return snapshot();
    if (status === 'riding') {
      // Never drop the player mid-tunnel; dock at the next station platform and settle full station-to-station distance.
      const edge = route.edges[currentStopIndex];
      if (edge) {
        const remDist = Math.max(0, edge.meters - segmentProgressM);
        distanceMeters += remDist;
        segmentProgressM = 0;
        currentStopIndex += 1;
      }
      phaseElapsed = 0;
      doorOpen = 1;
      syncPositionToStop(currentStopIndex);
    } else {
      syncPositionToStop(currentStopIndex);
    }
    return finishExit();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    cleanupInterior();
    if (status !== 'idle' && status !== 'exited') {
      status = 'exited';
    }
  }

  return {
    begin,
    update,
    skipToNextStop,
    alight,
    snapshot,
    dispose,
  };
}
