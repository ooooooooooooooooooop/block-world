import * as THREE from 'three';

// A source model is loaded once. Instances own transforms, never source geometry.
export function prepareStaticModel(scene, definition) {
  const units = definition.unitsPerMetre ?? 1;
  if (!(units > 0) || !Number.isFinite(units)) throw new RangeError(`Invalid units: ${definition.id}`);
  scene.updateMatrixWorld(true);
  const rotation = definition.rotation ?? [0, 0, 0];
  const sourceFrame = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rotation));
  sourceFrame.scale(new THREE.Vector3(1 / units, 1 / units, 1 / units));
  const parts = [], bounds = new THREE.Box3(), sourceGeometries = new Set();
  scene.traverse(object => {
    if (!object.isMesh) return;
    if (object.isSkinnedMesh || object.morphTargetInfluences?.length) throw new TypeError(`Static asset contains a rig: ${definition.id}`);
    const transform = new THREE.Matrix4().multiplyMatrices(sourceFrame, object.matrixWorld);
    const geometry = object.geometry.clone().applyMatrix4(transform);
    if (transform.determinant() < 0) {
      if (geometry.index) {
        const index = geometry.index;
        for (let i = 0; i < index.count; i += 3) { const b = index.getX(i + 1); index.setX(i + 1, index.getX(i + 2)); index.setX(i + 2, b); }
      } else {
        for (const attribute of Object.values(geometry.attributes)) for (let i = 0; i < attribute.count; i += 3) {
          for (let c = 0; c < attribute.itemSize; c++) {
            const a = (i + 1) * attribute.itemSize + c, b = (i + 2) * attribute.itemSize + c;
            [attribute.array[a], attribute.array[b]] = [attribute.array[b], attribute.array[a]];
          }
        }
      }
    }
    geometry.computeBoundingBox(); bounds.union(geometry.boundingBox);
    parts.push({geometry, material: object.material}); sourceGeometries.add(object.geometry);
  });
  const size = bounds.getSize(new THREE.Vector3());
  if (!parts.length || !size.toArray().every(n => Number.isFinite(n) && n > 1e-7)) {
    for (const part of parts) part.geometry.dispose();
    throw new RangeError(`Empty or degenerate model: ${definition.id}`);
  }
  const anchor = new THREE.Vector3((bounds.min.x + bounds.max.x) / 2, bounds.min.y, (bounds.min.z + bounds.max.z) / 2);
  for (const part of parts) { part.geometry.translate(-anchor.x, -anchor.y, -anchor.z); part.geometry.computeBoundingSphere(); }
  return {id: definition.id, parts, size: size.toArray(), sourceBounds: {min: bounds.min.toArray(), max: bounds.max.toArray()}, sourceGeometries};
}

function disposeResources(models, materials, textures) {
  for (const model of models.values()) for (const part of model.parts) part.geometry.dispose();
  for (const material of materials) material.dispose();
  const images = new Set();
  for (const texture of textures) { images.add(texture.source?.data); texture.dispose(); }
  for (const image of images) image?.close?.();
}

export async function createModelLibrary(catalog, {load, anisotropy = 1} = {}) {
  if (catalog.schemaVersion !== 1 || !Array.isArray(catalog.models) || !catalog.models.length) throw new TypeError('Invalid model catalog');
  const ids = new Set(catalog.models.map(model => model.id));
  if (ids.size !== catalog.models.length) throw new TypeError('Duplicate model definition');
  const models = new Map(), materials = new Set(), textures = new Set();
  const results = await Promise.allSettled(catalog.models.map(async definition => {
    if (!definition.id || !definition.url || !definition.license) throw new TypeError('Model needs identity, URL and license');
    const gltf = await load(definition.url);
    const sourceMaterials = new Set(), sourceGeometries = new Set(), sourceTextures = new Set();
    gltf.scene.traverse(object => { if (object.isMesh) { sourceGeometries.add(object.geometry); for (const material of Array.isArray(object.material) ? object.material : [object.material]) sourceMaterials.add(material); } });
    for (const material of sourceMaterials) for (const value of Object.values(material)) if (value?.isTexture) sourceTextures.add(value);
    let model;
    try {
    if (gltf.animations?.length) throw new TypeError(`Animated model needs an animation consumer: ${definition.id}`);
    const readyMaps = new Set([...sourceMaterials].map(material => material.map).filter(map => map?.image));
    if (readyMaps.size < (definition.requiredTextures ?? 0)) throw new Error(`Required palette/texture missing for ${definition.id}; check model texture dependencies`);
    model = prepareStaticModel(gltf.scene, definition); const materialMap = new Map();
    const adopt = original => {
      if (materialMap.has(original)) return materialMap.get(original);
      const map = original.map;
      if (map) {
        map.colorSpace = THREE.SRGBColorSpace; map.magFilter = THREE.NearestFilter;
        map.minFilter = THREE.LinearMipmapLinearFilter; map.anisotropy = anisotropy; map.needsUpdate = true; textures.add(map);
      }
      const material = new THREE.MeshLambertMaterial({name: original.name, color: original.color, map, side: original.side,
        transparent: original.transparent, opacity: original.opacity, alphaTest: original.alphaTest,
        vertexColors: original.vertexColors, emissiveIntensity: 0});
      material.userData.worldShared = true; material.userData.sourceAsset = definition.id;
      materialMap.set(original, material); materials.add(material); return material;
    };
    for (const part of model.parts) part.material = Array.isArray(part.material) ? part.material.map(adopt) : adopt(part.material);
    delete model.sourceGeometries;
    model.definition = definition; models.set(definition.id, model);
    } finally {
      for (const geometry of sourceGeometries) geometry.dispose();
      for (const material of sourceMaterials) material.dispose();
      const retainedImages = new Set([...textures].map(texture => texture.image)), closedImages = new Set();
      for (const texture of sourceTextures) if (!textures.has(texture)) {
        texture.dispose(); const image = texture.image;
        if (!retainedImages.has(image) && !closedImages.has(image)) { image?.close?.(); closedImages.add(image); }
      }
      if (model && !models.has(definition.id)) for (const part of model.parts) part.geometry.dispose();
    }
  }));
  const failures = results.flatMap((result, index) => result.status === 'rejected' ? [{id: catalog.models[index].id, url: catalog.models[index].url, reason: result.reason}] : []);
  if (failures.length) { disposeResources(models, materials, textures); throw new AggregateError(failures.map(result => result.reason),
    `City model assets failed: ${failures.map(result => `${result.id} (${result.url}): ${result.reason.message}`).join('; ')}`); }
  let disposed = false;
  return {models, catalog,
    get(id) { if (disposed) throw new Error('Model library disposed'); const model = models.get(id); if (!model) throw new RangeError(`Unknown model ${id}`); return model; },
    evidence() { return {version: catalog.version, units: 'metres', models: [...models.values()].map(model => ({id: model.id, size: model.size, parts: model.parts.length,
      triangles: model.parts.reduce((sum, part) => sum + (part.geometry.index?.count ?? part.geometry.attributes.position.count) / 3, 0),
      source: model.definition.source, license: model.definition.license}))}; },
    dispose() { if (disposed) return; disposed = true; disposeResources(models, materials, textures); models.clear(); },
  };
}

export async function loadCityModelCatalog(catalogUrl) {
  const response = await fetch(catalogUrl);
  if (!response.ok) throw new Error(`City model catalog HTTP ${response.status}`);
  return response.json();
}

export async function loadCityModels({anisotropy = 1, catalogUrl = '/assets/models/city-kit/catalog.json', catalog} = {}) {
  catalog ??= await loadCityModelCatalog(catalogUrl);
  const {GLTFLoader} = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  return createModelLibrary(catalog, {anisotropy, load: url => loader.loadAsync(url)});
}

export function createModelBatch(library, {capacity = 2048} = {}) {
  const root = new THREE.Group(); root.name = 'city-model-instances';
  const batches = new Map(), transform = new THREE.Object3D(), white = new THREE.Color(0xffffff);
  for (const model of library.models.values()) {
    const meshes = model.parts.map(part => {
      const mesh = new THREE.InstancedMesh(part.geometry, part.material, capacity);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.count = 0; mesh.visible = false;
      mesh.castShadow = mesh.receiveShadow = true; mesh.name = `asset-${model.id}`; root.add(mesh); return mesh;
    });
    batches.set(model.id, meshes);
  }
  let current = [];
  return {root,
    update(instances) {
      if (instances.length > capacity) throw new RangeError('City model instance capacity exceeded');
      for (const instance of instances) {
        library.get(instance.modelId);
        if (![...instance.position, ...instance.dimensions, instance.yaw ?? 0].every(Number.isFinite) || instance.dimensions.some(n => n <= 0)) throw new RangeError('Invalid city model transform');
      }
      for (const meshes of batches.values()) for (const mesh of meshes) mesh.count = 0;
      for (const instance of instances) {
        const model = library.get(instance.modelId), meshes = batches.get(instance.modelId), index = meshes[0].count;
        transform.position.fromArray(instance.position); transform.rotation.set(0, instance.yaw ?? 0, 0);
        transform.scale.set(...instance.dimensions.map((n, axis) => n / model.size[axis])); transform.updateMatrix();
        for (const mesh of meshes) { mesh.setMatrixAt(index, transform.matrix); mesh.setColorAt(index, instance.colour != null ? new THREE.Color(instance.colour) : white); mesh.count++; }
      }
      for (const meshes of batches.values()) for (const mesh of meshes) {
        mesh.visible = mesh.count > 0; mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        if (mesh.count) { mesh.computeBoundingBox(); mesh.computeBoundingSphere(); }
      }
      current = instances;
    },
    evidence() { return {count: current.length, capacity, buildings: new Set(current.map(instance => instance.buildingId)).size,
      batches: [...batches].map(([id, meshes]) => ({id, instances: meshes[0].count, drawMeshes: meshes.length})), examples: current.slice(0, 32)}; },
    dispose() { for (const meshes of batches.values()) for (const mesh of meshes) mesh.dispose(); root.clear(); batches.clear(); current = []; },
  };
}
