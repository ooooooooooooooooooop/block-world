import * as THREE from 'three';
import { prepareStaticModel } from './model-assets.mjs';

export const NONGEO_PROP_MAX_BYTES = 5 * 1024 * 1024;
export const NONGEO_EMISSIVE_BY_TIME = Object.freeze({
  day: 0.15,
  dusk: 0.75,
  sunset: 0.75,
  night: 1.45,
});

const FORBIDDEN_GEO_KEYS = new Set(['objectId', 'sourceKey', 'osmId', 'osmType', 'osmHint', 'lon', 'lat']);

function hasForbiddenGeoFields(obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (Array.isArray(obj)) return obj.some(hasForbiddenGeoFields);
  for (const [key, value] of Object.entries(obj)) {
    if (FORBIDDEN_GEO_KEYS.has(key)) return true;
    if (typeof value === 'string' && /\bosm:(?:node|way|relation)\//i.test(value)) return true;
    if (value && typeof value === 'object' && hasForbiddenGeoFields(value)) return true;
  }
  return false;
}

export function validateNonGeoPropCatalog(catalog) {
  if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) {
    throw new TypeError('Invalid nongeo-props catalog: expected object');
  }
  if (catalog.schemaVersion !== 1) {
    throw new TypeError(`Invalid nongeo-props schemaVersion: ${catalog.schemaVersion}`);
  }
  if (catalog.osmBound !== false) {
    throw new TypeError('Nongeo-props catalog must declare osmBound === false');
  }
  if (!Array.isArray(catalog.models) || catalog.models.length === 0) {
    throw new TypeError('Nongeo-props catalog must include at least one model');
  }
  const seen = new Set();
  for (const model of catalog.models) {
    if (!model?.id || !model.url || !model.license) {
      throw new TypeError('Nongeo-props model requires id, url, and license');
    }
    if (seen.has(model.id)) {
      throw new TypeError(`Duplicate nongeo-props model id: ${model.id}`);
    }
    seen.add(model.id);
    if (model.osmBound !== false) {
      throw new TypeError(`Nongeo-props model ${model.id} must declare osmBound === false`);
    }
    if (model.pointLights !== 0) {
      throw new TypeError(`Nongeo-props model ${model.id} must declare pointLights === 0`);
    }
    if (Number.isFinite(model.bytes) && model.bytes > NONGEO_PROP_MAX_BYTES) {
      throw new RangeError(`Nongeo-props model ${model.id} exceeds 5 MB budget`);
    }
    if (hasForbiddenGeoFields(model)) {
      throw new TypeError(`Nongeo-props model ${model.id} contains forbidden geographic/OSM fields`);
    }
  }
  return catalog;
}

export async function loadNonGeoPropCatalog(catalogUrl = './assets/models/nongeo-props/catalog.json') {
  if (typeof fetch !== 'function') {
    throw new Error('fetch is unavailable in this runtime');
  }
  const response = await fetch(catalogUrl);
  if (!response.ok) {
    throw new Error(`Nongeo-props catalog HTTP ${response.status}`);
  }
  const catalog = await response.json();
  return validateNonGeoPropCatalog(catalog);
}

function isNonBlackColor(color) {
  return Boolean(color && (color.r > 1e-4 || color.g > 1e-4 || color.b > 1e-4));
}

function collectMeshNames(scene) {
  const names = [];
  scene.traverse(object => {
    if (!object.isMesh) return;
    names.push({
      meshName: object.name || '',
      parentName: object.parent?.name || '',
    });
  });
  return names;
}

export function prepareNonGeoProp(scene, definition, { anisotropy = 1, timeMode = 'day' } = {}) {
  const meshNames = collectMeshNames(scene);
  const prepared = prepareStaticModel(scene, definition);
  const materialMap = new Map();
  const materials = new Set();
  const textures = new Set();
  const emissiveMaterials = [];
  const emissiveParts = [];
  const initialIntensity = NONGEO_EMISSIVE_BY_TIME[timeMode] ?? NONGEO_EMISSIVE_BY_TIME.day;

  const emissiveRuleByName = new Map();
  for (const rule of definition.emissiveParts ?? []) {
    if (rule?.partName) emissiveRuleByName.set(rule.partName, rule);
  }

  const configureTexture = texture => {
    if (!texture) return;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.anisotropy = anisotropy;
    texture.needsUpdate = true;
    textures.add(texture);
  };

  const adoptMaterial = (original, partInfo, fallbackRule) => {
    const cacheKey = fallbackRule ? `${original?.uuid ?? 'none'}::${fallbackRule.partName}` : original;
    if (materialMap.has(cacheKey)) return materialMap.get(cacheKey);

    const map = original?.map ?? null;
    const emissiveMap = original?.emissiveMap ?? null;
    configureTexture(map);
    configureTexture(emissiveMap);

    const sourceHasEmissive = isNonBlackColor(original?.emissive) || Boolean(emissiveMap);
    const isEmissive = sourceHasEmissive || Boolean(fallbackRule);

    const baseColor = fallbackRule?.colorHex
      ? new THREE.Color(fallbackRule.colorHex)
      : (original?.color ? original.color.clone() : new THREE.Color(0xffffff));

    const emissiveColor = sourceHasEmissive
      ? (original?.emissive ? original.emissive.clone() : new THREE.Color(0xffffff))
      : (fallbackRule?.emissiveHex ? new THREE.Color(fallbackRule.emissiveHex) : new THREE.Color(0x000000));

    const material = new THREE.MeshLambertMaterial({
      name: fallbackRule ? `${original?.name || 'flat_palette'}_${fallbackRule.partName}_emissive` : (original?.name || ''),
      color: baseColor,
      map,
      emissive: emissiveColor,
      emissiveMap,
      emissiveIntensity: isEmissive ? initialIntensity : 0,
      side: original?.side ?? THREE.FrontSide,
      transparent: Boolean(original?.transparent),
      opacity: Number.isFinite(original?.opacity) ? original.opacity : 1,
      alphaTest: Number.isFinite(original?.alphaTest) ? original.alphaTest : 0,
      vertexColors: Boolean(original?.vertexColors),
    });

    material.userData.worldShared = true;
    material.userData.nonGeoPropAsset = definition.id;
    material.userData.nonGeoEmissive = isEmissive;
    if (isEmissive) {
      material.userData.emissiveSource = sourceHasEmissive ? 'glb-material' : 'catalog-part-rule';
      emissiveMaterials.push(material);
      emissiveParts.push({
        partIndex: partInfo.partIndex,
        meshName: partInfo.meshName,
        parentName: partInfo.parentName,
        role: fallbackRule?.role ?? 'source-emissive',
        emissiveSource: material.userData.emissiveSource,
        emissiveHex: `#${emissiveColor.getHexString()}`,
      });
    }

    materialMap.set(cacheKey, material);
    materials.add(material);
    return material;
  };

  let minY = Infinity;
  let maxY = -Infinity;
  const parts = prepared.parts.map((part, index) => {
    part.geometry.computeBoundingBox();
    if (part.geometry.boundingBox) {
      minY = Math.min(minY, part.geometry.boundingBox.min.y);
      maxY = Math.max(maxY, part.geometry.boundingBox.max.y);
    }
    const names = meshNames[index] ?? { meshName: '', parentName: '' };
    const fallbackRule =
      emissiveRuleByName.get(names.meshName) ??
      emissiveRuleByName.get(names.parentName) ??
      emissiveRuleByName.get(`part_${index}`) ??
      null;
    const partInfo = { partIndex: index, ...names };
    const material = Array.isArray(part.material)
      ? part.material.map(m => adoptMaterial(m, partInfo, fallbackRule))
      : adoptMaterial(part.material, partInfo, fallbackRule);
    return {
      geometry: part.geometry,
      material,
      meshName: names.meshName,
      parentName: names.parentName,
    };
  });

  delete prepared.sourceGeometries;

  return {
    id: prepared.id,
    definition,
    parts,
    size: prepared.size,
    sourceBounds: prepared.sourceBounds,
    alignedMinY: Number.isFinite(minY) ? minY : 0,
    alignedMaxY: Number.isFinite(maxY) ? maxY : prepared.size[1],
    emissiveMaterials,
    emissiveParts,
    pointLightCount: 0,
    materials,
    textures,
    dispose() {
      for (const part of parts) part.geometry.dispose();
      for (const material of materials) material.dispose();
      const images = new Set();
      for (const texture of textures) {
        images.add(texture.source?.data);
        texture.dispose();
      }
      for (const image of images) image?.close?.();
      materials.clear();
      textures.clear();
    },
  };
}

function pointInPolygon2D(x, z, polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i][0], zi = polygon[i][1];
    const xj = polygon[j][0], zj = polygon[j][1];
    const intersects = ((zi > z) !== (zj > z)) && (x < ((xj - xi) * (z - zi)) / ((zj - zi) || 1e-12) + xi);
    if (intersects) inside = !inside;
  }
  return inside;
}

function distToSegment2D(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const len2 = dx * dx + dz * dz;
  if (len2 <= 1e-12) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len2));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

function buildingClearance(x, z, buildings) {
  let minDist = Infinity;
  for (const building of buildings ?? []) {
    if (Number.isFinite(building.minX) && Number.isFinite(building.maxX) &&
        Number.isFinite(building.minZ) && Number.isFinite(building.maxZ)) {
      if (x < building.minX - 4 || x > building.maxX + 4 || z < building.minZ - 4 || z > building.maxZ + 4) {
        continue;
      }
    }
    const polygon = building.polygon ?? building.footprint;
    if (Array.isArray(polygon) && polygon.length >= 3) {
      if (pointInPolygon2D(x, z, polygon)) return -1;
      for (let i = 0; i < polygon.length; i++) {
        const a = polygon[i];
        const b = polygon[(i + 1) % polygon.length];
        minDist = Math.min(minDist, distToSegment2D(x, z, a[0], a[1], b[0], b[1]));
      }
    } else if (Number.isFinite(building.minX) && Number.isFinite(building.maxX) &&
               Number.isFinite(building.minZ) && Number.isFinite(building.maxZ)) {
      const dx = Math.max(building.minX - x, 0, x - building.maxX);
      const dz = Math.max(building.minZ - z, 0, z - building.maxZ);
      if (dx === 0 && dz === 0) return -1;
      minDist = Math.min(minDist, Math.hypot(dx, dz));
    }
  }
  return minDist;
}

function extractRoadPointXZ(point) {
  if (Array.isArray(point)) {
    return point.length >= 3 ? [point[0], point[2]] : [point[0], point[1]];
  }
  return [point.x, point.z];
}

function roadCenterlineClearance(x, z, roads) {
  let minEdgeClearance = Infinity;
  let minCenterDist = Infinity;
  for (const road of roads ?? []) {
    const pts = road.points;
    if (!Array.isArray(pts) || pts.length < 2) continue;
    const halfWidth = Number.isFinite(road.width) ? road.width * 0.5 : 3.5;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, az] = extractRoadPointXZ(pts[i]);
      const [bx, bz] = extractRoadPointXZ(pts[i + 1]);
      if (![ax, az, bx, bz].every(Number.isFinite)) continue;
      const dist = distToSegment2D(x, z, ax, az, bx, bz);
      if (dist < minCenterDist) minCenterDist = dist;
      const edgeClearance = dist - halfWidth;
      if (edgeClearance < minEdgeClearance) minEdgeClearance = edgeClearance;
    }
  }
  return { minEdgeClearance, minCenterDist };
}

export function selectSafeNonGeoPlacement({ entry, start, heightAt, radiusRange = [5.5, 10.0] }) {
  if (!entry || !start || !Number.isFinite(start.x) || !Number.isFinite(start.z)) return null;
  const originX = Number(entry.originX ?? 0);
  const originZ = Number(entry.originZ ?? 0);
  const span = Number(entry.terrain?.size ?? 1024);
  const [minR, maxR] = radiusRange;
  const radii = [6.5, 7.5, 8.5, 5.8, 9.5, 10.0].filter(r => r >= minR && r <= maxR);
  // Prefer angles roughly east/northeast/southeast of spawn (visible from default spawn view)
  const angles = [];
  for (let i = 0; i < 16; i++) {
    angles.push((i * Math.PI * 2) / 16 + Math.PI * 0.125);
  }

  let best = null;
  for (const radius of radii) {
    for (const angle of angles) {
      const x = start.x + Math.cos(angle) * radius;
      const z = start.z + Math.sin(angle) * radius;
      if (x < originX + 2 || x > originX + span - 2 || z < originZ + 2 || z > originZ + span - 2) continue;

      const bClear = buildingClearance(x, z, entry.buildings);
      if (bClear < 1.2) continue;

      const centerY = heightAt(x, z);
      if (!Number.isFinite(centerY)) continue;
      const cornerYs = [
        heightAt(x - 0.6, z - 0.3),
        heightAt(x + 0.6, z - 0.3),
        heightAt(x - 0.6, z + 0.3),
        heightAt(x + 0.6, z + 0.3),
      ];
      if (!cornerYs.every(Number.isFinite)) continue;
      const slopeSpan = Math.max(...cornerYs, centerY) - Math.min(...cornerYs, centerY);
      if (slopeSpan > 0.25) continue;

      const { minEdgeClearance, minCenterDist } = roadCenterlineClearance(x, z, entry.roads);
      // Strongly prefer completely outside carriageway (edgeClearance >= 0.8m) and flat terrain
      const offCarriageway = minEdgeClearance >= 0.8 ? 1 : 0;
      const score =
        offCarriageway * 1000 +
        Math.min(minEdgeClearance, 6) * 20 +
        Math.min(minCenterDist, 15) * 3 -
        slopeSpan * 80 -
        Math.abs(radius - 7.5) * 1.5;

      if (!best || score > best.score) {
        // Face slightly toward spawn point so bollard + hanging lantern are both clearly visible
        const yaw = Math.atan2(start.x - x, start.z - z) + Math.PI * 0.25;
        best = {
          x,
          y: centerY,
          z,
          yaw,
          radius,
          slopeSpan: Number(slopeSpan.toFixed(4)),
          buildingClearance: Number.isFinite(bClear) ? Number(bClear.toFixed(2)) : null,
          roadEdgeClearance: Number.isFinite(minEdgeClearance) ? Number(minEdgeClearance.toFixed(2)) : null,
          roadCenterDist: Number.isFinite(minCenterDist) ? Number(minCenterDist.toFixed(2)) : null,
          score,
        };
      }
    }
  }
  return best;
}

export function buildNonGeoColliders(placement, boxes, assetId = 'nongeo_prop') {
  if (!placement || ![placement.x, placement.y, placement.z, placement.yaw].every(Number.isFinite)) {
    throw new TypeError('Invalid nongeo prop placement');
  }
  if (!Array.isArray(boxes)) {
    throw new TypeError('Invalid nongeo prop collision boxes');
  }
  const c = Math.cos(placement.yaw);
  const s = Math.sin(placement.yaw);
  const alongX = c;
  const alongZ = -s;
  return boxes.map((b, index) => {
    if (
      !Array.isArray(b) ||
      b.length !== 6 ||
      !b.every(Number.isFinite) ||
      b[0] >= b[3] ||
      b[1] >= b[4] ||
      b[2] >= b[5]
    ) {
      throw new TypeError(`Invalid nongeo prop collision box at index ${index}`);
    }
    const localX = (b[0] + b[3]) / 2;
    const localZ = (b[2] + b[5]) / 2;
    return {
      x: placement.x + c * localX + s * localZ,
      z: placement.z - s * localX + c * localZ,
      alongX,
      alongZ,
      halfAlong: (b[3] - b[0]) / 2,
      halfAcross: (b[5] - b[2]) / 2,
      minY: placement.y + b[1],
      maxY: placement.y + b[4],
      kind: 'nongeo-prop-solid',
      id: `${assetId}:solid:${index}`,
      nonGeoDecorativeProp: true,
      osmBound: false,
    };
  });
}

export function createNonGeoPropKit({
  catalogUrl = './assets/models/nongeo-props/catalog.json',
  anisotropy = 1,
  start = null,
  chunkSize = 1024,
  loadCatalog = loadNonGeoPropCatalog,
  loadGltf = null,
  loadCollision = null,
  onCollidersChanged = null,
  shouldDeferLoad = null,
  defer = true,
} = {}) {
  let disposed = false;
  let catalog = null;
  let preparedModel = null;
  let collisionBoxes = [];
  let loadWarning = null;
  let loadingPromise = null;
  let deferredOffline = false;
  let offlineWarned = false;
  let currentTimeMode = 'day';
  let currentEmissiveIntensity = NONGEO_EMISSIVE_BY_TIME.day;

  const mountedByEntry = new Map();
  const pendingEntries = new Map();

  const targetChunkKey =
    start && Number.isFinite(start.x) && Number.isFinite(start.z) && Number.isFinite(chunkSize) && chunkSize > 0
      ? `${Math.floor(start.x / chunkSize)}_${Math.floor(start.z / chunkSize)}`
      : null;

  function applyEmissiveIntensity(intensity) {
    currentEmissiveIntensity = intensity;
    if (!preparedModel) return;
    for (const material of preparedModel.emissiveMaterials) {
      material.emissiveIntensity = intensity;
    }
  }

  function mountOnEntry(entry, heightAt) {
    if (disposed || !preparedModel || !entry?.group || mountedByEntry.has(entry.key)) return null;
    if (targetChunkKey && entry.key !== targetChunkKey) return null;

    const placement = selectSafeNonGeoPlacement({ entry, start, heightAt });
    if (!placement) return null;

    const group = new THREE.Group();
    group.name = `nongeo-prop:${preparedModel.id}`;
    group.position.set(placement.x - entry.originX, placement.y, placement.z - entry.originZ);
    group.rotation.y = placement.yaw;

    for (const part of preparedModel.parts) {
      const mesh = new THREE.Mesh(part.geometry, part.material);
      mesh.name = part.meshName || part.parentName || `nongeo-${preparedModel.id}`;
      mesh.castShadow = true;
      mesh.receiveShadow = false;
      mesh.userData.sharedGeometry = true;
      group.add(mesh);
    }

    const colliders = collisionBoxes.length
      ? buildNonGeoColliders(placement, collisionBoxes, preparedModel.id)
      : [];
    if (colliders.length) {
      entry.furniture ??= [];
      entry.furniture.push(...colliders);
      onCollidersChanged?.(entry);
    }

    group.userData = {
      nonGeoDecorativeProp: true,
      osmBound: false,
      assetId: preparedModel.id,
      collisionBoxes,
    };

    entry.group.add(group);
    const record = {
      chunkKey: entry.key,
      assetId: preparedModel.id,
      osmBound: false,
      x: placement.x,
      y: placement.y,
      z: placement.z,
      yaw: placement.yaw,
      groundY: placement.y,
      propMinY: placement.y + preparedModel.alignedMinY,
      groundError: Math.abs(preparedModel.alignedMinY),
      radiusFromStart: placement.radius,
      slopeSpan: placement.slopeSpan,
      buildingClearance: placement.buildingClearance,
      roadEdgeClearance: placement.roadEdgeClearance,
      roadCenterDist: placement.roadCenterDist,
      pointLightCount: 0,
      colliderCount: colliders.length,
      group,
      entryRef: entry,
      colliders,
    };
    mountedByEntry.set(entry.key, record);
    return record;
  }

  function detachMountedColliders(mounted) {
    if (!mounted?.colliders?.length) return;
    const entry = mounted.entryRef;
    if (Array.isArray(entry?.furniture)) {
      const toRemove = new Set(mounted.colliders);
      let writeIdx = 0;
      for (let i = 0; i < entry.furniture.length; i++) {
        if (!toRemove.has(entry.furniture[i])) {
          entry.furniture[writeIdx++] = entry.furniture[i];
        }
      }
      entry.furniture.length = writeIdx;
    }
    onCollidersChanged?.(entry);
  }

  function disposeObject3DResources(root, retainedTextures = null) {
    if (!root || typeof root.traverse !== 'function') return;
    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();
    root.traverse(obj => {
      if (!obj?.isMesh) return;
      if (obj.geometry) geometries.add(obj.geometry);
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of list) {
        if (!mat) continue;
        materials.add(mat);
        for (const value of Object.values(mat)) {
          if (value?.isTexture) textures.add(value);
        }
      }
    });
    for (const geometry of geometries) geometry.dispose?.();
    for (const material of materials) material.dispose?.();
    const retainedImages = new Set();
    if (retainedTextures) {
      for (const tex of retainedTextures) retainedImages.add(tex.source?.data ?? tex.image);
    }
    const closedImages = new Set();
    for (const texture of textures) {
      if (retainedTextures?.has(texture)) continue;
      texture.dispose?.();
      const image = texture.source?.data ?? texture.image;
      if (image && !retainedImages.has(image) && !closedImages.has(image)) {
        image.close?.();
        closedImages.add(image);
      }
    }
  }

  async function loadAll() {
    let gltf = null;
    try {
      let gltfLoaderMod = null;
      if (typeof loadGltf === 'function') {
        catalog = await loadCatalog(catalogUrl);
      } else {
        const [loadedCatalog, loaderMod] = await Promise.all([
          loadCatalog(catalogUrl),
          import('three/addons/loaders/GLTFLoader.js'),
        ]);
        catalog = loadedCatalog;
        gltfLoaderMod = loaderMod;
      }
      if (disposed) return;
      const definition = catalog.models[0];

      const gltfTask =
        typeof loadGltf === 'function'
          ? loadGltf(definition.url, definition)
          : new gltfLoaderMod.GLTFLoader().loadAsync(definition.url);

      if (definition.collisionUrl) {
        const collisionTask = (async () => {
          try {
            let col = null;
            if (typeof loadCollision === 'function') {
              col = await loadCollision(definition.collisionUrl, definition);
            } else if (typeof fetch === 'function') {
              const resp = await fetch(definition.collisionUrl);
              if (disposed) return null;
              if (resp.ok) col = await resp.json();
            }
            return Array.isArray(col?.boxes) ? col.boxes : null;
          } catch (err) {
            console.warn('Nongeo prop collision metadata unavailable:', err?.message ?? err);
            return null;
          }
        })();
        const [loadedGltf, loadedCollisionBoxes] = await Promise.all([gltfTask, collisionTask]);
        gltf = loadedGltf;
        if (disposed) return;
        if (Array.isArray(loadedCollisionBoxes)) collisionBoxes = loadedCollisionBoxes;
      } else {
        gltf = await gltfTask;
        if (disposed) return;
      }

      if (gltf.animations?.length) {
        throw new TypeError(`Animated nongeo prop unsupported: ${definition.id}`);
      }
      preparedModel = prepareNonGeoProp(gltf.scene, definition, {
        anisotropy,
        timeMode: currentTimeMode,
      });
      disposeObject3DResources(gltf.scene, preparedModel.textures);
      gltf = null;
      applyEmissiveIntensity(currentEmissiveIntensity);

      for (const [key, pending] of pendingEntries.entries()) {
        pendingEntries.delete(key);
        mountOnEntry(pending.entry, pending.heightAt);
      }
      loadWarning = null;
      return true;
    } catch (error) {
      loadWarning = error?.message ?? String(error);
      console.warn('Nongeo props skipped:', loadWarning);
      return false;
    } finally {
      disposeObject3DResources(gltf?.scene, preparedModel?.textures ?? null);
    }
  }

  function ensureLoaded() {
    if (disposed || preparedModel) {
      return Promise.resolve(Boolean(preparedModel));
    }
    if (loadingPromise) {
      return loadingPromise;
    }
    if (typeof shouldDeferLoad === 'function' && shouldDeferLoad()) {
      deferredOffline = true;
      loadWarning = 'offline without service worker';
      if (!offlineWarned) {
        offlineWarned = true;
        console.warn('Nongeo props skipped:', loadWarning);
      }
      return Promise.resolve(false);
    }
    deferredOffline = false;
    loadWarning = null;
    loadingPromise = loadAll().finally(() => {
      loadingPromise = null;
    });
    return loadingPromise;
  }

  function isWelcomeStillBlocking() {
    const welcome = globalThis.document?.getElementById?.('welcome');
    return Boolean(welcome && !welcome.hidden && welcome.dataset?.sceneReady !== 'true');
  }

  let welcomeObserver = null;
  let deferredTimer = null;
  let deferredIdleId = null;

  function clearDeferredHandles() {
    if (welcomeObserver) {
      welcomeObserver.disconnect();
      welcomeObserver = null;
    }
    if (deferredTimer !== null) {
      clearTimeout(deferredTimer);
      deferredTimer = null;
    }
    if (deferredIdleId !== null && typeof globalThis.cancelIdleCallback === 'function') {
      globalThis.cancelIdleCallback(deferredIdleId);
      deferredIdleId = null;
    }
  }

  function scheduleBackgroundLoad() {
    if (disposed || preparedModel || loadingPromise) return;
    if (!isWelcomeStillBlocking()) {
      clearDeferredHandles();
      if (typeof globalThis.requestIdleCallback === 'function') {
        deferredIdleId = globalThis.requestIdleCallback(() => {
          deferredIdleId = null;
          if (!disposed) void ensureLoaded();
        }, { timeout: 2500 });
      } else {
        deferredTimer = setTimeout(() => {
          deferredTimer = null;
          if (!disposed) void ensureLoaded();
        }, 0);
      }
      return;
    }
    if (welcomeObserver || deferredTimer !== null) return;
    const welcome = globalThis.document?.getElementById?.('welcome');
    if (welcome && typeof globalThis.MutationObserver === 'function') {
      welcomeObserver = new globalThis.MutationObserver(() => {
        if (!isWelcomeStillBlocking()) {
          scheduleBackgroundLoad();
        }
      });
      welcomeObserver.observe(welcome, {
        attributes: true,
        attributeFilter: ['data-scene-ready', 'hidden'],
      });
    } else {
      deferredTimer = setTimeout(() => {
        deferredTimer = null;
        scheduleBackgroundLoad();
      }, 250);
    }
  }

  const onOnline = typeof shouldDeferLoad === 'function'
    ? () => {
        if (!disposed && !preparedModel && deferredOffline) {
          void ensureLoaded();
        }
      }
    : null;
  if (onOnline) {
    globalThis.addEventListener?.('online', onOnline);
  }

  let eagerReady = null;
  if (defer && isWelcomeStillBlocking()) {
    scheduleBackgroundLoad();
  } else {
    eagerReady = ensureLoaded();
  }

  return {
    get ready() {
      if (eagerReady) return eagerReady;
      clearDeferredHandles();
      eagerReady = ensureLoaded();
      return eagerReady;
    },
    decorate(entry, heightAt) {
      if (disposed || !entry) return null;
      if (targetChunkKey && entry.key !== targetChunkKey) return null;
      if (preparedModel) {
        return mountOnEntry(entry, heightAt);
      }
      pendingEntries.set(entry.key, { entry, heightAt });
      if (
        deferredOffline &&
        !loadingPromise &&
        typeof shouldDeferLoad === 'function' &&
        !shouldDeferLoad()
      ) {
        void ensureLoaded();
      } else if (!loadingPromise && !eagerReady && defer) {
        scheduleBackgroundLoad();
      }
      return null;
    },
    setTime(mode) {
      if (!Object.hasOwn(NONGEO_EMISSIVE_BY_TIME, mode)) return;
      currentTimeMode = mode;
      applyEmissiveIntensity(NONGEO_EMISSIVE_BY_TIME[mode]);
    },
    setLightingSample(sample) {
      const a = sample?.pmrem?.a;
      const b = sample?.pmrem?.b;
      const weight = Number(sample?.pmrem?.weight ?? 0);
      const ia = NONGEO_EMISSIVE_BY_TIME[a] ?? NONGEO_EMISSIVE_BY_TIME.day;
      const ib = NONGEO_EMISSIVE_BY_TIME[b] ?? ia;
      applyEmissiveIntensity(THREE.MathUtils.lerp(ia, ib, weight));
    },
    releaseEntry(entry) {
      if (!entry) return;
      pendingEntries.delete(entry.key);
      const mounted = mountedByEntry.get(entry.key);
      if (mounted) {
        mounted.group?.parent?.remove(mounted.group);
        detachMountedColliders(mounted);
        mountedByEntry.delete(entry.key);
      }
    },
    evidence() {
      return {
        version: catalog?.version ?? null,
        assetClass: catalog?.assetClass ?? 'non-geographic-decorative-prop',
        osmBound: false,
        targetChunkKey,
        loaded: Boolean(preparedModel),
        warning: loadWarning,
        timeMode: currentTimeMode,
        emissiveIntensity: currentEmissiveIntensity,
        pointLightCount: 0,
        model: preparedModel
          ? {
              id: preparedModel.id,
              sha256: preparedModel.definition.sha256 ?? null,
              bytes: preparedModel.definition.bytes ?? null,
              size: preparedModel.size,
              alignedMinY: preparedModel.alignedMinY,
              parts: preparedModel.parts.length,
              emissiveParts: preparedModel.emissiveParts,
              collisionBoxCount: collisionBoxes.length,
            }
          : null,
        instances: [...mountedByEntry.values()].map(({ group, entryRef, colliders, ...rest }) => rest),
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      clearDeferredHandles();
      if (onOnline) {
        globalThis.removeEventListener?.('online', onOnline);
      }
      pendingEntries.clear();
      for (const mounted of mountedByEntry.values()) {
        mounted.group?.parent?.remove(mounted.group);
        detachMountedColliders(mounted);
      }
      mountedByEntry.clear();
      preparedModel?.dispose();
      preparedModel = null;
    },
  };
}
