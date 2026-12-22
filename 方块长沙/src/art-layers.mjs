import * as THREE from 'three';
import {
  DEFAULT_ART_PROFILE_ID,
  getArtProfile,
  resolveArtProfileConfig,
} from './art-profile.mjs';

export function NOOP_RAYCAST() {}

function isForbiddenPointLight(object) {
  return Boolean(object && (object.isPointLight === true || object.type === 'PointLight'));
}

function describeObject(object) {
  const name = object?.name ? `#${object.name}` : '';
  const type = object?.type || 'Object3D';
  return `${type}${name}`;
}

function traverseTree(root, visit) {
  if (!root) return;
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    visit(node);
    const children = node.children;
    if (Array.isArray(children) && children.length > 0) {
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push(children[i]);
      }
    }
  }
}

function pruneForbiddenPointLights(root) {
  if (!root) return;
  const toRemove = [];
  traverseTree(root, (node) => {
    if (isForbiddenPointLight(node)) {
      toRemove.push(node);
    }
  });
  for (const node of toRemove) {
    if (node.parent && typeof node.parent.remove === 'function') {
      node.parent.remove(node);
    }
  }
}

export function enforceDecorativeContract(root, { layerId = 'unknown', requireRootDecorative = true } = {}) {
  if (!root || typeof root !== 'object') {
    throw new TypeError(`[art-layers:${layerId}] Expected a Three.js Object3D root`);
  }

  // Pass 1: validate entire subtree before mutating any node.
  if (requireRootDecorative && root.userData?.decorative !== true) {
    throw new Error(
      `[art-layers:${layerId}] Decorative contract violation on ${describeObject(root)}: userData.decorative must be true`,
    );
  }

  traverseTree(root, (node) => {
    if (isForbiddenPointLight(node)) {
      throw new Error(
        `[art-layers:${layerId}] Redline violation: forbidden PointLight detected at ${describeObject(node)}`,
      );
    }
    if (node.userData && Object.hasOwn(node.userData, 'decorative') && node.userData.decorative !== true) {
      throw new Error(
        `[art-layers:${layerId}] Decorative contract violation on ${describeObject(node)}: userData.decorative must be true`,
      );
    }
  });

  // Pass 2: enforce non-pickable raycast and normalize decorative flag on all descendants.
  let nodeCount = 0;
  traverseTree(root, (node) => {
    if (!node.userData || typeof node.userData !== 'object') {
      node.userData = {};
    }
    node.userData.decorative = true;
    node.raycast = NOOP_RAYCAST;
    nodeCount++;
  });

  return nodeCount;
}

function estimateGeometryBytes(geometry, seenGeometries) {
  if (!geometry || seenGeometries.has(geometry)) return 0;
  seenGeometries.add(geometry);
  let bytes = 0;
  if (geometry.index?.array?.byteLength) {
    bytes += geometry.index.array.byteLength;
  }
  const attributes = geometry.attributes;
  if (attributes && typeof attributes === 'object') {
    for (const attr of Object.values(attributes)) {
      if (attr?.array?.byteLength) {
        bytes += attr.array.byteLength;
      }
    }
  }
  return bytes;
}

function estimateGeometryTriangles(geometry) {
  if (!geometry) return 0;
  const rawCount = geometry.index
    ? geometry.index.count
    : (geometry.attributes?.position?.count ?? 0);
  if (rawCount <= 0) return 0;
  const drawCount = Number.isFinite(geometry.drawRange?.count)
    ? Math.min(rawCount, geometry.drawRange.count)
    : rawCount;
  return Math.floor(Math.max(0, drawCount) / 3);
}

function measureLayerRoot(layerRoot, seenGeometries) {
  let drawCalls = 0;
  let triangles = 0;
  let instances = 0;
  let memoryBytes = 0;

  const walk = (node, parentVisible) => {
    const visible = parentVisible && node.visible !== false;

    if (node.geometry) {
      memoryBytes += estimateGeometryBytes(node.geometry, seenGeometries);
    }
    if (node.isInstancedMesh) {
      if (node.instanceMatrix?.array?.byteLength) {
        memoryBytes += node.instanceMatrix.array.byteLength;
      }
      if (node.instanceColor?.array?.byteLength) {
        memoryBytes += node.instanceColor.array.byteLength;
      }
      const count = Math.max(0, node.count | 0);
      if (visible && count > 0) {
        drawCalls += 1;
        instances += count;
        triangles += estimateGeometryTriangles(node.geometry) * count;
      }
    } else if (node.isMesh) {
      if (visible) {
        drawCalls += 1;
        instances += 1;
        triangles += estimateGeometryTriangles(node.geometry);
      }
    } else if (node.isLine || node.isPoints || node.isSprite) {
      if (visible) {
        drawCalls += 1;
        instances += 1;
      }
    }

    const children = node.children;
    if (Array.isArray(children) && children.length > 0) {
      for (let i = 0; i < children.length; i++) {
        walk(children[i], visible);
      }
    }
  };

  walk(layerRoot, true);

  return {
    drawCalls,
    triangles,
    instances,
    memoryBytes,
    memoryMB: Number((memoryBytes / (1024 * 1024)).toFixed(4)),
  };
}

function disposeObjectTree(root) {
  if (!root) return;
  const geometries = new Set();
  const materials = new Set();
  traverseTree(root, (node) => {
    if (node.geometry && typeof node.geometry.dispose === 'function') {
      geometries.add(node.geometry);
    }
    if (node.material) {
      const list = Array.isArray(node.material) ? node.material : [node.material];
      for (const mat of list) {
        if (mat && typeof mat.dispose === 'function') {
          materials.add(mat);
        }
      }
    }
  });
  for (const geometry of geometries) geometry.dispose();
  for (const material of materials) material.dispose();
}

export function createArtLayerHost({
  scene = null,
  camera = null,
  profile = DEFAULT_ART_PROFILE_ID,
  qualityTier = 'high',
  edgeMode,
} = {}) {
  const initialProfileId = typeof profile === 'string' ? profile : (profile?.id ?? DEFAULT_ART_PROFILE_ID);
  let currentProfileId = initialProfileId;
  let currentQualityTier = qualityTier;
  let currentEdgeMode = edgeMode;
  let currentProfile = getArtProfile(currentProfileId, { fallback: true });
  let currentProfileConfig = resolveArtProfileConfig(currentProfileId, currentQualityTier, {
    edgeMode: currentEdgeMode,
  });
  let disposed = false;

  const hostRoot = new THREE.Group();
  hostRoot.name = 'art-layer-host';
  hostRoot.userData.decorative = true;
  hostRoot.raycast = NOOP_RAYCAST;
  if (scene && typeof scene.add === 'function') {
    scene.add(hostRoot);
  }

  const layers = new Map();
  const activeChunks = new Map();
  let orderedLayers = [];

  function assertNotDisposed(action) {
    if (disposed) {
      throw new Error(`Cannot call ${action}() on a disposed art layer host`);
    }
  }

  function rebuildOrder() {
    orderedLayers = [...layers.values()].sort(
      (a, b) => a.order - b.order || a.seq - b.seq,
    );
  }

  function buildLayerContext(entry) {
    return {
      id: entry.id,
      root: entry.root,
      scene,
      camera,
      getProfile: () => currentProfile,
      getProfileConfig: () => currentProfileConfig,
      getActiveChunks: () => [...activeChunks.values()],
    };
  }

  function sanitizeRemainingLayerTree(entry) {
    pruneForbiddenPointLights(entry.root);
    traverseTree(entry.root, (node) => {
      if (node.userData && Object.hasOwn(node.userData, 'decorative') && node.userData.decorative !== true) {
        node.userData.decorative = true;
      }
    });
    if (!entry.root.userData || typeof entry.root.userData !== 'object') {
      entry.root.userData = {};
    }
    entry.root.userData.decorative = true;
    enforceDecorativeContract(entry.root, { layerId: entry.id, requireRootDecorative: true });
  }

  function validateLayerChildren(entry, previousChildren = null) {
    const children = [...entry.root.children];
    let firstError = null;
    for (const child of children) {
      try {
        enforceDecorativeContract(child, { layerId: entry.id, requireRootDecorative: true });
      } catch (err) {
        if (!firstError) {
          firstError = err;
        }
        if (previousChildren && !previousChildren.has(child)) {
          entry.root.remove(child);
        } else {
          pruneForbiddenPointLights(child);
        }
      }
    }
    if (firstError) {
      sanitizeRemainingLayerTree(entry);
      throw firstError;
    }
    if (!entry.root.userData || typeof entry.root.userData !== 'object') {
      entry.root.userData = {};
    }
    entry.root.userData.decorative = true;
    entry.root.raycast = NOOP_RAYCAST;
  }

  function runLayerCallbackWithValidation(entry, invoke) {
    const snapshot = new Set(entry.root.children);
    let result;
    let callbackErr = null;
    try {
      result = invoke();
    } catch (err) {
      callbackErr = err;
    }
    validateLayerChildren(entry, snapshot);
    if (callbackErr) {
      throw callbackErr;
    }
    return result;
  }

  let nextSeq = 0;

  function registerLayer(descriptor) {
    assertNotDisposed('registerLayer');
    if (!descriptor || typeof descriptor !== 'object') {
      throw new TypeError('Layer descriptor must be an object');
    }
    const id = descriptor.id;
    if (typeof id !== 'string' || id.trim().length === 0) {
      throw new TypeError('Layer descriptor must provide a non-empty string id');
    }
    if (layers.has(id)) {
      throw new Error(`Art layer "${id}" is already registered`);
    }

    const layerRoot = new THREE.Group();
    layerRoot.name = `art-layer:${id}`;
    layerRoot.userData.decorative = true;
    layerRoot.raycast = NOOP_RAYCAST;

    const entry = {
      id,
      order: Number.isFinite(descriptor.order) ? descriptor.order : 0,
      seq: nextSeq++,
      enabled: descriptor.enabled !== false,
      descriptor,
      root: layerRoot,
      context: null,
    };
    entry.context = buildLayerContext(entry);
    hostRoot.add(layerRoot);

    try {
      if (typeof descriptor.mount === 'function') {
        const mounted = descriptor.mount(entry.context);
        if (mounted && mounted !== layerRoot) {
          layerRoot.add(mounted);
        }
      }
      validateLayerChildren(entry);

      // Replay already-loaded chunks so late-registered layers stay synchronized.
      if (typeof descriptor.onChunkLoaded === 'function' && activeChunks.size > 0) {
        for (const chunkMeta of activeChunks.values()) {
          runLayerCallbackWithValidation(entry, () => {
            descriptor.onChunkLoaded(chunkMeta, entry.context);
          });
        }
      }
    } catch (err) {
      hostRoot.remove(layerRoot);
      if (typeof descriptor.dispose === 'function') {
        try {
          descriptor.dispose(entry.context);
        } catch {
          // Preserve the original contract error.
        }
      }
      throw err;
    }

    layers.set(id, entry);
    rebuildOrder();

    return {
      id: entry.id,
      root: entry.root,
      setEnabled(flag) {
        entry.enabled = Boolean(flag);
        entry.root.visible = entry.enabled;
      },
    };
  }

  function unregisterLayer(id, { disposeResources = true } = {}) {
    assertNotDisposed('unregisterLayer');
    const entry = layers.get(id);
    if (!entry) return false;
    layers.delete(id);
    rebuildOrder();
    try {
      if (typeof entry.descriptor.dispose === 'function') {
        entry.descriptor.dispose(entry.context);
      } else if (disposeResources) {
        disposeObjectTree(entry.root);
      }
    } finally {
      hostRoot.remove(entry.root);
    }
    return true;
  }

  function setProfile(profileId, options = {}) {
    assertNotDisposed('setProfile');
    currentProfileId = typeof profileId === 'string' ? profileId : (profileId?.id ?? DEFAULT_ART_PROFILE_ID);
    if (options.qualityTier !== undefined) {
      currentQualityTier = options.qualityTier;
    }
    if (options.edgeMode !== undefined) {
      currentEdgeMode = options.edgeMode;
    }
    currentProfile = getArtProfile(currentProfileId, { fallback: true });
    currentProfileConfig = resolveArtProfileConfig(currentProfileId, currentQualityTier, {
      edgeMode: currentEdgeMode,
    });

    for (const entry of orderedLayers) {
      if (typeof entry.descriptor.onProfileChange === 'function') {
        runLayerCallbackWithValidation(entry, () => {
          entry.descriptor.onProfileChange(currentProfileConfig, entry.context);
        });
      }
    }
    return currentProfileConfig;
  }

  function* onChunkLoadedSteps(chunkMeta) {
    assertNotDisposed('onChunkLoaded');
    if (!chunkMeta || typeof chunkMeta.key !== 'string' || chunkMeta.key.length === 0) {
      throw new TypeError('onChunkLoaded requires chunkMeta with a non-empty string key');
    }
    activeChunks.set(chunkMeta.key, chunkMeta);
    for (const entry of orderedLayers) {
      if (typeof entry.descriptor.onChunkLoaded === 'function') {
        runLayerCallbackWithValidation(entry, () => {
          entry.descriptor.onChunkLoaded(chunkMeta, entry.context);
        });
        yield;
      }
    }
  }

  function onChunkLoaded(chunkMeta) {
    for (const _ of onChunkLoadedSteps(chunkMeta)) {}
  }

  function onChunkDisposed(chunkKey) {
    assertNotDisposed('onChunkDisposed');
    if (typeof chunkKey !== 'string' || chunkKey.length === 0) return false;
    const existed = activeChunks.delete(chunkKey);
    for (const entry of orderedLayers) {
      if (typeof entry.descriptor.onChunkDisposed === 'function') {
        runLayerCallbackWithValidation(entry, () => {
          entry.descriptor.onChunkDisposed(chunkKey, entry.context);
        });
      }
    }
    return existed;
  }

  function update(frameContext = {}) {
    assertNotDisposed('update');
    if (frameContext.qualityTier && frameContext.qualityTier !== currentQualityTier) {
      setProfile(currentProfileId, { qualityTier: frameContext.qualityTier });
    }
    const enriched = {
      time: 'day',
      weather: 'clear',
      camera,
      activeChunks: [...activeChunks.values()],
      delta: 0,
      elapsed: 0,
      ...frameContext,
      qualityTier: currentProfileConfig.qualityTier,
      profile: currentProfile,
      profileConfig: currentProfileConfig,
    };

    for (const entry of orderedLayers) {
      if (!entry.enabled) continue;
      if (typeof entry.descriptor.update === 'function') {
        runLayerCallbackWithValidation(entry, () => {
          entry.descriptor.update(enriched, entry.context);
        });
      }
    }
  }

  function getEvidence() {
    const seenGeometries = new Set();
    const layerStats = {};
    let totalDrawCalls = 0;
    let totalTriangles = 0;
    let totalInstances = 0;
    let totalMemoryBytes = 0;

    for (const entry of orderedLayers) {
      const custom = typeof entry.descriptor.getEvidence === 'function'
        ? runLayerCallbackWithValidation(entry, () => entry.descriptor.getEvidence(entry.context))
        : null;
      const measured = measureLayerRoot(entry.root, seenGeometries);
      layerStats[entry.id] = {
        id: entry.id,
        enabled: entry.enabled,
        order: entry.order,
        ...measured,
        ...(custom && typeof custom === 'object' ? { extra: custom } : {}),
      };
      totalDrawCalls += measured.drawCalls;
      totalTriangles += measured.triangles;
      totalInstances += measured.instances;
      totalMemoryBytes += measured.memoryBytes;
    }

    const totalMemoryMB = Number((totalMemoryBytes / (1024 * 1024)).toFixed(4));
    const budget = currentProfileConfig.layerBudget;
    const withinBudget =
      totalDrawCalls <= budget.maxDrawCalls &&
      totalTriangles <= budget.maxTriangles &&
      totalInstances <= budget.maxInstances &&
      totalMemoryMB <= budget.maxMemoryMB;

    return {
      profileId: currentProfileConfig.profileId,
      qualityTier: currentProfileConfig.qualityTier,
      activeChunkCount: activeChunks.size,
      layerCount: orderedLayers.length,
      layers: layerStats,
      totals: {
        drawCalls: totalDrawCalls,
        triangles: totalTriangles,
        instances: totalInstances,
        memoryBytes: totalMemoryBytes,
        memoryMB: totalMemoryMB,
      },
      budget,
      withinBudget,
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    const reverse = [...orderedLayers].reverse();
    const errors = [];
    try {
      for (const entry of reverse) {
        try {
          if (typeof entry.descriptor.dispose === 'function') {
            entry.descriptor.dispose(entry.context);
          } else {
            disposeObjectTree(entry.root);
          }
        } catch (err) {
          errors.push(err);
          try {
            disposeObjectTree(entry.root);
          } catch {
            // Best-effort cleanup of remaining GPU resources after plugin dispose failure.
          }
        } finally {
          hostRoot.remove(entry.root);
        }
      }
    } finally {
      layers.clear();
      orderedLayers = [];
      activeChunks.clear();
      if (hostRoot.parent) {
        hostRoot.parent.remove(hostRoot);
      }
    }
    if (errors.length === 1) {
      throw errors[0];
    }
    if (errors.length > 1) {
      throw new AggregateError(
        errors,
        `[art-layers] ${errors.length} layer(s) failed during host dispose()`,
      );
    }
  }

  return {
    root: hostRoot,
    registerLayer,
    unregisterLayer,
    update,
    onChunkLoaded,
    onChunkLoadedSteps,
    onChunkDisposed,
    setProfile,
    getProfile: () => currentProfile,
    getProfileConfig: () => currentProfileConfig,
    listLayers: () => orderedLayers.map((entry) => ({
      id: entry.id,
      order: entry.order,
      enabled: entry.enabled,
    })),
    getEvidence,
    dispose,
  };
}
