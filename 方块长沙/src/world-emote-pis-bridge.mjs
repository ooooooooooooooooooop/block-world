import * as THREE from 'three';
import { createEmoteFaceDecals } from './emote-face-decal.mjs';
import { createPisScreenMount } from './pis-screen-mount.mjs';
import { createMetroStationKit } from './metro-station-kit.mjs';
import { createBusStopKit } from './bus-stop-kit.mjs';

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);

function findHeadMesh(playerRoot) {
  if (!playerRoot || typeof playerRoot !== 'object') return null;
  if (playerRoot.isMesh && playerRoot.name === 'head') return playerRoot;
  if (typeof playerRoot.getObjectByName === 'function') {
    const direct = playerRoot.getObjectByName('head');
    if (direct && direct.isMesh) return direct;
  }
  let found = null;
  if (typeof playerRoot.traverse === 'function') {
    playerRoot.traverse((node) => {
      if (!found && node && node.isMesh && node.name === 'head') {
        found = node;
      }
    });
  }
  return found;
}

function extractMetroStations(chunkData) {
  if (!isPlainObject(chunkData)) return [];
  const raw = Array.isArray(chunkData.metroStations)
    ? chunkData.metroStations
    : (Array.isArray(chunkData.transit?.metroStations) ? chunkData.transit.metroStations : []);
  return raw.filter((item) => isPlainObject(item) && isFiniteNumber(item.x) && isFiniteNumber(item.z));
}

function extractBusStops(chunkData) {
  if (!isPlainObject(chunkData)) return [];
  const raw = Array.isArray(chunkData.busStops)
    ? chunkData.busStops
    : (Array.isArray(chunkData.transit?.busStops) ? chunkData.transit.busStops : []);
  return raw.filter((item) => isPlainObject(item) && isFiniteNumber(item.x) && isFiniteNumber(item.z));
}

/**
 * Unified world bridge for 3D emote pixel-face decals, transit station kits,
 * and PIS screen mounting/updates.
 * Zero extra scene lights, zero animation loops, never mutates input data.
 */
export function createWorldEmotePisBridge({ maxEmotes = 8, maxPisScreens = 6, maxPisHz = 2 } = {}) {
  const emoteFaceDecals = createEmoteFaceDecals({ maxActive: maxEmotes });
  const pisScreenMount = createPisScreenMount({ maxScreens: maxPisScreens, maxHz: maxPisHz });

  const mounted = new Map();
  let disposed = false;

  function attachPlayer(playerRoot) {
    if (disposed || !playerRoot) return false;
    const headMesh = findHeadMesh(playerRoot);
    if (!headMesh) return false;
    return emoteFaceDecals.attach('player', headMesh);
  }

  function triggerEmote(emoteId, seed = 0) {
    if (disposed) return false;
    if (typeof emoteId !== 'string' || !emoteId.trim()) {
      return emoteFaceDecals.stop('player');
    }
    const safeSeed = isFiniteNumber(seed) ? seed : 0;
    return emoteFaceDecals.play('player', emoteId.trim(), safeSeed);
  }

  function mountChunkTransit(chunkKey, chunkGroup, chunkData, sampleTerrain) {
    if (
      disposed ||
      typeof chunkKey !== 'string' ||
      !chunkKey ||
      !chunkGroup ||
      typeof chunkGroup.add !== 'function' ||
      !isPlainObject(chunkData)
    ) {
      return { mounted: false, metroCount: 0, busCount: 0, pisMounted: 0 };
    }

    const existing = mounted.get(chunkKey);
    if (existing) {
      return {
        mounted: true,
        metroCount: existing.metroCount,
        busCount: existing.busCount,
        pisMounted: existing.pisMounted,
        alreadyMounted: true,
      };
    }

    const metroItems = extractMetroStations(chunkData);
    const busItems = extractBusStops(chunkData);
    if (metroItems.length === 0 && busItems.length === 0) {
      return { mounted: false, metroCount: 0, busCount: 0, pisMounted: 0 };
    }

    const groundAt = typeof sampleTerrain === 'function' ? sampleTerrain : null;
    const transitGroup = new THREE.Group();
    transitGroup.name = `chunk-transit-${chunkKey}`;

    const kits = [];
    let metroCount = 0;
    let busCount = 0;
    let pisMounted = 0;

    for (const item of metroItems) {
      const yaw = isFiniteNumber(item.yaw)
        ? item.yaw
        : (isFiniteNumber(item.heading) ? item.heading : 0);
      const stationName = typeof item.stationName === 'string' && item.stationName
        ? item.stationName
        : (typeof item.name === 'string' && item.name ? item.name : undefined);
      const stationNameEn = typeof item.stationNameEn === 'string'
        ? item.stationNameEn
        : (typeof item.nameEn === 'string' ? item.nameEn : undefined);
      const lineId = typeof item.lineId === 'string' && item.lineId ? item.lineId : 'line-1';
      const lineRef = typeof item.lineRef === 'string' && item.lineRef
        ? item.lineRef
        : (typeof item.ref === 'string' && item.ref ? item.ref : '1');

      const kit = createMetroStationKit({
        x: item.x,
        z: item.z,
        yaw,
        groundAt,
        lineId,
        lineRef,
        colour: item.colour,
        stationName,
        stationNameEn,
        doorCount: isFiniteNumber(item.doorCount) ? item.doorCount : 4,
        gateCount: isFiniteNumber(item.gateCount) ? item.gateCount : 2,
        gateMode: item.gateMode,
        destination: typeof item.destination === 'string' ? item.destination : undefined,
        etaSeconds: isFiniteNumber(item.etaSeconds) ? item.etaSeconds : undefined,
      });

      transitGroup.add(kit.root);
      const mountRes = pisScreenMount.mountOnStation(kit.root);
      pisMounted += mountRes.mounted;
      kits.push(kit);
      metroCount += 1;
    }

    for (const item of busItems) {
      const heading = isFiniteNumber(item.heading)
        ? item.heading
        : (isFiniteNumber(item.yaw) ? item.yaw : 0);
      const stopSpec = {
        id: item.id,
        name: item.name,
        x: item.x,
        z: item.z,
      };
      const kit = createBusStopKit({
        stop: stopSpec,
        routes: Array.isArray(item.routes) ? item.routes : [],
        groundAt,
        heading,
      });

      transitGroup.add(kit.root);
      const mountRes = pisScreenMount.mountOnStation(kit.root);
      pisMounted += mountRes.mounted;
      kits.push(kit);
      busCount += 1;
    }

    chunkGroup.add(transitGroup);
    mounted.set(chunkKey, {
      chunkGroup,
      transitGroup,
      kits,
      metroCount,
      busCount,
      pisMounted,
    });

    return { mounted: true, metroCount, busCount, pisMounted };
  }

  function unmountChunkTransit(chunkKey) {
    const entry = mounted.get(chunkKey);
    if (!entry) return false;
    mounted.delete(chunkKey);

    for (const kit of entry.kits) {
      if (kit && typeof kit.dispose === 'function') {
        kit.dispose();
      }
    }
    entry.kits.length = 0;
    entry.transitGroup.removeFromParent();
    entry.transitGroup.clear();
    return true;
  }

  function update(dtSec, { hour = 12, pisSummary = null, activeEmote = null } = {}) {
    if (disposed) {
      return { pisUpdated: false, renderedTextures: 0 };
    }
    const safeDt = isFiniteNumber(dtSec) && dtSec > 0 ? dtSec : 0;
    const safeHour = isFiniteNumber(hour) ? hour : 12;

    if (!activeEmote) {
      emoteFaceDecals.stop('player');
    }
    emoteFaceDecals.update(safeDt);

    pisScreenMount.setNight(safeHour < 6 || safeHour >= 19);
    const pisResult = pisScreenMount.update(pisSummary, safeDt);
    return {
      pisUpdated: Boolean(pisResult?.updated),
      renderedTextures: pisResult?.renderedTextures ?? 0,
    };
  }

  function evidence() {
    return {
      emote: emoteFaceDecals.evidence(),
      pis: pisScreenMount.evidence(),
      mountedChunks: mounted.size,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const key of Array.from(mounted.keys())) {
      unmountChunkTransit(key);
    }
    emoteFaceDecals.dispose();
    pisScreenMount.dispose();
  }

  return {
    attachPlayer,
    triggerEmote,
    mountChunkTransit,
    unmountChunkTransit,
    update,
    evidence,
    dispose,
  };
}
