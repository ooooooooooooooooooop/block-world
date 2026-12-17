import * as THREE from 'three';
import { createPisTexture, layoutPisBoard, PIS_STYLES } from './transit-pis.mjs';

export const DEFAULT_MAX_SCREENS = 6;
export const MAX_UPDATES_PER_SEC = 2;
export const DEFAULT_DAY_EMISSIVE = 0.6;
export const DEFAULT_NIGHT_EMISSIVE = 1.0;

const DEFAULT_STATION_TEX_SIZE = Object.freeze({ width: 512, height: 128 });
const DEFAULT_CABIN_TEX_SIZE = Object.freeze({ width: 512, height: 64 });
const SURFACE_OFFSET_M = 0.003;
const BYTES_PER_PIXEL_RGBA8 = 4;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function finiteOr(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function defaultBrowserCanvasFactory() {
  if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
    return (width, height) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      return canvas;
    };
  }
  return null;
}

function getBoxDimensions(mesh) {
  const params = mesh?.geometry?.parameters;
  if (
    params &&
    Number.isFinite(params.width) &&
    Number.isFinite(params.height) &&
    Number.isFinite(params.depth)
  ) {
    return {
      width: Math.abs(params.width * (mesh.scale?.x ?? 1)),
      height: Math.abs(params.height * (mesh.scale?.y ?? 1)),
      depth: Math.abs(params.depth * (mesh.scale?.z ?? 1)),
    };
  }
  return null;
}

function resolveArrivalScreenAnchors(group, anchors) {
  for (const child of group.children) {
    if (!child || !child.isMesh || child.isInstancedMesh) continue;
    const dims = getBoxDimensions(child);
    if (!dims) continue;
    // metro-station-kit buildArrivalDisplayScreen creates front/back plates: 1.72 x 0.46 x 0.02 at z = ±0.095
    if (dims.width >= 0.6 && dims.height >= 0.2 && dims.depth <= 0.05) {
      const sign = child.position.z < 0 ? -1 : 1;
      anchors.push({
        source: 'metro-arrival-screen',
        kind: 'station',
        style: 'lcd-platform',
        parent: group,
        targetMesh: child,
        width: dims.width,
        height: dims.height,
        position: {
          x: child.position.x,
          y: child.position.y,
          z: child.position.z + sign * (dims.depth * 0.5 + SURFACE_OFFSET_M),
        },
        rotationY: sign < 0 ? Math.PI : 0,
        normalAxis: sign < 0 ? '-z' : '+z',
      });
    }
  }
}

function resolveBusStopAnchor(mesh, anchors) {
  const dims = getBoxDimensions(mesh);
  if (!dims || dims.width < 0.3 || dims.height < 0.3) return;
  anchors.push({
    source: 'bus-stop-electronic-sign',
    kind: 'station',
    style: 'bus-eboard',
    parent: mesh.parent,
    targetMesh: mesh,
    width: dims.width,
    height: dims.height,
    position: {
      x: mesh.position.x,
      y: mesh.position.y,
      z: mesh.position.z + dims.depth * 0.5 + SURFACE_OFFSET_M,
    },
    rotationY: 0,
    normalAxis: '+z',
  });
}

function resolveCarInteriorAnchors(group, anchors) {
  for (const child of group.children) {
    if (!child || !child.isMesh || child.isInstancedMesh) continue;
    const dims = getBoxDimensions(child);
    if (!dims) continue;
    // metro-ride-session buildAuthoredCarInterior overhead strip housing: 0.04 x 0.14 x 15.0 at x = ±1.22, y = 2.02
    const isOverheadStripBg =
      dims.width <= 0.06 &&
      dims.height >= 0.10 &&
      dims.height <= 0.25 &&
      dims.depth >= 4.0 &&
      Math.abs(child.position.x) >= 0.8 &&
      child.position.y >= 1.7;
    if (!isOverheadStripBg) continue;

    const inwardSign = child.position.x > 0 ? -1 : 1;
    anchors.push({
      source: 'metro-car-interior',
      kind: 'cabin',
      style: 'led-strip',
      parent: group,
      targetMesh: child,
      width: Math.min(dims.depth, 2.2),
      height: dims.height,
      position: {
        x: child.position.x + inwardSign * (dims.width * 0.5 + SURFACE_OFFSET_M + 0.008),
        y: child.position.y,
        z: child.position.z,
      },
      rotationY: inwardSign < 0 ? -Math.PI * 0.5 : Math.PI * 0.5,
      normalAxis: inwardSign < 0 ? '-x' : '+x',
    });
  }
}

function resolveTrainGlowCabAnchors(instancedMesh, anchors) {
  const count = Number.isInteger(instancedMesh.count) ? instancedMesh.count : 0;
  if (count <= 0 || typeof instancedMesh.getMatrixAt !== 'function') return;

  const mat = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  for (let i = 0; i < count; i++) {
    instancedMesh.getMatrixAt(i, mat);
    mat.decompose(pos, quat, scale);
    // metro-train-voxel buildCarBlueprint cab-led-screen: x=0, y=2.98, scale=(W*0.48≈1.344, 0.18, 0.06)
    const isCabLed =
      Math.abs(pos.x) < 0.05 &&
      pos.y >= 2.8 &&
      pos.y <= 3.15 &&
      scale.x >= 0.8 &&
      scale.x <= 2.0 &&
      scale.y >= 0.12 &&
      scale.y <= 0.30 &&
      scale.z <= 0.10;
    if (!isCabLed) continue;

    const sign = pos.z < 0 ? -1 : 1;
    anchors.push({
      source: 'metro-train-cab-led',
      kind: 'cabin',
      style: 'led-strip',
      parent: instancedMesh.parent,
      targetMesh: instancedMesh,
      instanceIndex: i,
      width: scale.x,
      height: scale.y,
      position: {
        x: pos.x,
        y: pos.y,
        z: pos.z + sign * (scale.z * 0.5 + SURFACE_OFFSET_M + 0.002),
      },
      rotationY: sign < 0 ? Math.PI : 0,
      normalAxis: sign < 0 ? '-z' : '+z',
    });
  }
}

function resolveTaggedAnchor(mesh, kindFilter, anchors) {
  const tag = mesh.userData?.pisScreenAnchor;
  if (!tag) return;
  const dims = getBoxDimensions(mesh);
  const width = finiteOr(tag.width, dims?.width ?? 0);
  const height = finiteOr(tag.height, dims?.height ?? 0);
  if (width <= 0 || height <= 0) return;

  const anchorKind = tag.kind === 'cabin' ? 'cabin' : 'station';
  if (kindFilter !== 'any' && anchorKind !== kindFilter) return;

  const style = PIS_STYLES.includes(tag.style)
    ? tag.style
    : (anchorKind === 'cabin' ? 'led-strip' : 'lcd-platform');
  const depth = dims?.depth ?? 0.02;
  const sign = tag.normalAxis === '-z' ? -1 : 1;

  anchors.push({
    source: 'tagged-screen-anchor',
    kind: anchorKind,
    style,
    parent: mesh.parent,
    targetMesh: mesh,
    width,
    height,
    position: {
      x: mesh.position.x,
      y: mesh.position.y,
      z: mesh.position.z + sign * (depth * 0.5 + SURFACE_OFFSET_M),
    },
    rotationY: finiteOr(tag.rotationY, sign < 0 ? Math.PI : 0),
    normalAxis: sign < 0 ? '-z' : '+z',
  });
}

/**
 * Resolve mountable PIS screen anchors strictly from existing kit geometry.
 * Never fabricates anchors when no matching station/cabin geometry exists.
 */
export function resolveScreenAnchors(root, options = {}) {
  if (!root || typeof root.traverse !== 'function') return [];
  const opts = isPlainObject(options) ? options : {};
  const kindFilter = opts.kind === 'station' || opts.kind === 'cabin' ? opts.kind : 'any';

  const anchors = [];
  const visitedArrivalGroups = new Set();
  const visitedInteriorGroups = new Set();

  root.traverse((node) => {
    if (!node) return;

    if (kindFilter === 'any' || kindFilter === 'station') {
      if (node.name === 'metro-arrival-screen' && !visitedArrivalGroups.has(node)) {
        visitedArrivalGroups.add(node);
        resolveArrivalScreenAnchors(node, anchors);
      }
      if (
        node.isMesh &&
        !node.isInstancedMesh &&
        node.parent &&
        (node.name === 'e-sign-screen' || node.userData?.electronicBusSign === true)
      ) {
        resolveBusStopAnchor(node, anchors);
      }
    }

    if (kindFilter === 'any' || kindFilter === 'cabin') {
      if (node.name === 'metro-car-interior' && !visitedInteriorGroups.has(node)) {
        visitedInteriorGroups.add(node);
        resolveCarInteriorAnchors(node, anchors);
      }
      if (node.isInstancedMesh && node.name === 'metro-train-glow' && node.parent) {
        resolveTrainGlowCabAnchors(node, anchors);
      }
    }

    if (node.isMesh && node.parent && node.userData?.pisScreenAnchor) {
      resolveTaggedAnchor(node, kindFilter, anchors);
    }
  });

  return anchors;
}

function normalizeAnchor(raw, fallbackParent, fallbackKind) {
  if (!isPlainObject(raw)) return null;
  const parent = raw.parent && typeof raw.parent.add === 'function' ? raw.parent : fallbackParent;
  if (!parent || typeof parent.add !== 'function') return null;

  const width = finiteOr(raw.width, 0);
  const height = finiteOr(raw.height, 0);
  if (width <= 0 || height <= 0) return null;

  const pos = raw.position;
  if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) {
    return null;
  }

  const kind = raw.kind === 'cabin' || raw.kind === 'station' ? raw.kind : fallbackKind;
  const style = PIS_STYLES.includes(raw.style)
    ? raw.style
    : (kind === 'cabin' ? 'led-strip' : 'lcd-platform');

  return {
    source: typeof raw.source === 'string' && raw.source ? raw.source : 'explicit-anchor',
    kind,
    style,
    parent,
    targetMesh: raw.targetMesh ?? null,
    instanceIndex: Number.isInteger(raw.instanceIndex) ? raw.instanceIndex : null,
    width,
    height,
    position: { x: pos.x, y: pos.y, z: pos.z },
    rotationY: finiteOr(raw.rotationY, 0),
    normalAxis: typeof raw.normalAxis === 'string' ? raw.normalAxis : '+z',
  };
}

function buildAnchorKey(anchor) {
  const p = anchor.position;
  const px = Math.round(p.x * 1000);
  const py = Math.round(p.y * 1000);
  const pz = Math.round(p.z * 1000);
  const parentUuid = anchor.parent?.uuid ?? 'no-parent';
  const inst = anchor.instanceIndex !== null ? `#${anchor.instanceIndex}` : '';
  return `${parentUuid}:${anchor.source}${inst}:${px},${py},${pz}:${anchor.normalAxis}`;
}

function resolveBoardForStyle(summary, style) {
  if (isPlainObject(summary)) {
    const srcBoard = isPlainObject(summary.board)
      ? summary.board
      : (Array.isArray(summary.rows) && isPlainObject(summary.header) ? summary : null);

    if (srcBoard) {
      if (srcBoard.style === style) return srcBoard;
      return layoutPisBoard({
        style,
        locale: summary.locale ?? srcBoard.locale,
        nowS: finiteOr(summary.nowS, finiteOr(srcBoard.nowS, 0)),
        reducedMotion: Boolean(summary.reducedMotion ?? srcBoard.reducedMotion),
        approaching: Boolean(srcBoard.alertRow),
        stationName: srcBoard.header?.titleZh,
        stationNameEn: srcBoard.header?.titleEn,
        lines: Array.isArray(srcBoard.lines) ? srcBoard.lines : [],
        arrivals: Array.isArray(summary.arrivals) ? summary.arrivals : [],
      });
    }

    return layoutPisBoard({
      style,
      locale: summary.locale,
      nowS: finiteOr(summary.nowS, 0),
      reducedMotion: Boolean(summary.reducedMotion),
      stationName: summary.stationName ?? summary.announcement?.currentStopName,
      stationNameEn: summary.stationNameEn ?? summary.announcement?.currentStopNameEn,
      lines: Array.isArray(summary.lines) ? summary.lines : [],
      arrivals: Array.isArray(summary.arrivals) ? summary.arrivals : [],
    });
  }

  return layoutPisBoard({ style });
}

export function createPisScreenMount(options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const MAX_HARD_SCREENS = 8;
  const MAX_TOTAL_BYTES = 786432;
  const maxScreens = clamp(Math.floor(finiteOr(opts.maxScreens, DEFAULT_MAX_SCREENS)), 0, MAX_HARD_SCREENS);
  const maxHz = clamp(finiteOr(opts.maxHz, MAX_UPDATES_PER_SEC), 0.1, MAX_UPDATES_PER_SEC);
  const minUpdateIntervalS = 1 / maxHz;
  const dayEmissive = clamp(finiteOr(opts.dayEmissiveIntensity, DEFAULT_DAY_EMISSIVE), 0, 1.5);
  const nightEmissive = clamp(finiteOr(opts.nightEmissiveIntensity, DEFAULT_NIGHT_EMISSIVE), 0, 1.5);

  const stationTexWidth = clamp(Math.floor(finiteOr(opts.stationTexWidth, DEFAULT_STATION_TEX_SIZE.width)), 16, DEFAULT_STATION_TEX_SIZE.width);
  const stationTexHeight = clamp(Math.floor(finiteOr(opts.stationTexHeight, DEFAULT_STATION_TEX_SIZE.height)), 16, DEFAULT_STATION_TEX_SIZE.height);
  const cabinTexWidth = clamp(Math.floor(finiteOr(opts.cabinTexWidth, DEFAULT_CABIN_TEX_SIZE.width)), 16, DEFAULT_CABIN_TEX_SIZE.width);
  const cabinTexHeight = clamp(Math.floor(finiteOr(opts.cabinTexHeight, DEFAULT_CABIN_TEX_SIZE.height)), 16, DEFAULT_CABIN_TEX_SIZE.height);
  const createCanvas = typeof opts.createCanvas === 'function'
    ? opts.createCanvas
    : defaultBrowserCanvasFactory();

  let isNight = Boolean(opts.night);
  let disposed = false;
  let skipped = 0;
  let screenSeq = 0;

  let totalElapsedS = 0;
  let elapsedSinceUpdateS = 0;
  let hasRenderedOnce = false;
  const updateTimestamps = [];

  const mountedScreens = [];
  const mountedKeySet = new Set();
  const texturePool = [];

  function currentEmissiveIntensity() {
    return isNight ? nightEmissive : dayEmissive;
  }

  function allocateTextureEntry(style) {
    const isCabin = style === 'led-strip';
    const width = isCabin ? cabinTexWidth : stationTexWidth;
    const height = isCabin ? cabinTexHeight : stationTexHeight;
    const pisTex = createPisTexture({
      style,
      width,
      height,
      ...(createCanvas ? { createCanvas } : {}),
    });
    const entry = {
      style,
      width,
      height,
      bytes: width * height * BYTES_PER_PIXEL_RGBA8,
      pisTex,
      refCount: 0,
    };
    texturePool.push(entry);
    return entry;
  }

  function mountAnchors(root, rawAnchors, kind) {
    if (disposed) {
      return { mounted: 0, skipped: true, reason: 'disposed', screenIds: [] };
    }
    if (!root || typeof root.add !== 'function') {
      skipped += 1;
      return { mounted: 0, skipped: true, reason: 'invalid-root', screenIds: [] };
    }

    const candidates = Array.isArray(rawAnchors)
      ? rawAnchors
      : resolveScreenAnchors(root, { kind });

    const validAnchors = [];
    for (const item of candidates) {
      const normalized = normalizeAnchor(item, root, kind);
      if (!normalized) continue;
      const key = buildAnchorKey(normalized);
      if (mountedKeySet.has(key)) continue;
      validAnchors.push({ anchor: normalized, key });
    }

    if (validAnchors.length === 0) {
      skipped += 1;
      return { mounted: 0, skipped: true, reason: 'no-anchors', screenIds: [] };
    }

    const remaining = maxScreens - mountedScreens.length;
    if (remaining <= 0) {
      skipped += 1;
      return { mounted: 0, skipped: true, reason: 'max-screens-reached', screenIds: [] };
    }

    const toMount = validAnchors.slice(0, remaining);
    const screenIds = [];
    const batchTexturesByStyle = new Map();

    for (const { anchor, key } of toMount) {
      let texEntry = batchTexturesByStyle.get(anchor.style);
      if (!texEntry) {
        const isCabin = anchor.style === 'led-strip';
        const nextBytes = (isCabin ? cabinTexWidth * cabinTexHeight : stationTexWidth * stationTexHeight) * 4;
        const currentBytes = texturePool.reduce((sum, entry) => sum + entry.bytes, 0);
        if (currentBytes + nextBytes > MAX_TOTAL_BYTES) {
          skipped += 1;
          continue;
        }
        texEntry = allocateTextureEntry(anchor.style);
        batchTexturesByStyle.set(anchor.style, texEntry);
      }

      const geometry = new THREE.PlaneGeometry(anchor.width, anchor.height);
      const material = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: texEntry.pisTex.texture,
        emissive: new THREE.Color(0xffffff),
        emissiveMap: texEntry.pisTex.texture,
        emissiveIntensity: currentEmissiveIntensity(),
        roughness: 0.35,
        metalness: 0.05,
      });

      const id = `pis-screen-${++screenSeq}`;
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = id;
      mesh.position.set(anchor.position.x, anchor.position.y, anchor.position.z);
      mesh.rotation.y = anchor.rotationY;
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.userData = {
        pisMountedScreen: true,
        pisScreenId: id,
        pisStyle: anchor.style,
        pisSource: anchor.source,
      };

      anchor.parent.add(mesh);
      texEntry.refCount += 1;
      mountedKeySet.add(key);

      mountedScreens.push({
        id,
        key,
        kind: anchor.kind,
        style: anchor.style,
        source: anchor.source,
        mesh,
        geometry,
        material,
        texEntry,
      });
      screenIds.push(id);
    }

    return {
      mounted: screenIds.length,
      skipped: false,
      reason: null,
      screenIds,
    };
  }

  function mountOnStation(stationRoot, anchors) {
    return mountAnchors(stationRoot, anchors, 'station');
  }

  function mountOnCabin(cabinRoot, anchors) {
    return mountAnchors(cabinRoot, anchors, 'cabin');
  }

  function pruneUpdateTimestamps() {
    const cutoff = totalElapsedS - 1.0 + 1e-9;
    while (updateTimestamps.length > 0 && updateTimestamps[0] <= cutoff) {
      updateTimestamps.shift();
    }
  }

  function update(summary, dtSec = 0) {
    if (disposed || mountedScreens.length === 0) {
      return { updated: false, renderedTextures: 0 };
    }

    const safeDt = typeof dtSec === 'number' && Number.isFinite(dtSec) && dtSec > 0 ? dtSec : 0;
    totalElapsedS += safeDt;
    elapsedSinceUpdateS += safeDt;
    pruneUpdateTimestamps();

    const due = !hasRenderedOnce || elapsedSinceUpdateS >= minUpdateIntervalS - 1e-9;
    if (!due) {
      return { updated: false, renderedTextures: 0 };
    }

    const renderDt = hasRenderedOnce ? elapsedSinceUpdateS : safeDt;
    elapsedSinceUpdateS = 0;
    hasRenderedOnce = true;

    const boardCache = new Map();
    let renderedTextures = 0;
    for (const entry of texturePool) {
      if (entry.refCount <= 0 || entry.pisTex.isDisposed()) continue;
      let board = boardCache.get(entry.style);
      if (!board) {
        board = resolveBoardForStyle(summary, entry.style);
        boardCache.set(entry.style, board);
      }
      entry.pisTex.render(board, renderDt);
      renderedTextures += 1;
    }

    updateTimestamps.push(totalElapsedS);
    pruneUpdateTimestamps();

    return { updated: true, renderedTextures };
  }

  function setNight(night) {
    if (disposed) return;
    isNight = Boolean(night);
    const intensity = currentEmissiveIntensity();
    for (const screen of mountedScreens) {
      screen.material.emissiveIntensity = intensity;
    }
  }

  function evidence() {
    pruneUpdateTimestamps();
    let bytes = 0;
    let activeTextures = 0;
    for (const entry of texturePool) {
      if (entry.refCount > 0 && !entry.pisTex.isDisposed()) {
        bytes += entry.bytes;
        activeTextures += 1;
      }
    }
    return {
      screens: mountedScreens.length,
      textures: activeTextures,
      bytes,
      updatesPerSec: disposed ? 0 : updateTimestamps.length,
      skipped,
      night: isNight,
      emissiveIntensity: currentEmissiveIntensity(),
      maxScreens,
      maxHz,
      disposed,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const screen of mountedScreens) {
      screen.mesh.removeFromParent();
      screen.geometry.dispose();
      screen.material.dispose();
    }
    mountedScreens.length = 0;
    mountedKeySet.clear();
    for (const entry of texturePool) {
      entry.refCount = 0;
      entry.pisTex.dispose();
    }
    texturePool.length = 0;
    updateTimestamps.length = 0;
    skipped = 0;
    hasRenderedOnce = false;
    elapsedSinceUpdateS = 0;
  }

  return {
    mountOnStation,
    mountOnCabin,
    update,
    setNight,
    evidence,
    dispose,
  };
}
