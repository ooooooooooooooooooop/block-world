import * as THREE from 'three';

const FAR_LAYER = 28;
export const FAR_SKYLINE_NEAR = 600;
export const FAR_SKYLINE_FAR = 12000;

export function createFarSkyline(scene, data) {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const normals = geometry.getAttribute('normal');
  const colors = [];
  for (let i = 0; i < normals.count; i++) {
    const shade = .70 + .23 * normals.getY(i) + .08 * normals.getX(i) - .04 * normals.getZ(i);
    colors.push(shade, shade, shade);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const material = new THREE.MeshBasicMaterial({color: 0x79818f, vertexColors: true});
  const mesh = new THREE.InstancedMesh(geometry, material, data.buildings.length);
  mesh.name = 'far-building-skyline';
  mesh.frustumCulled = false;
  mesh.raycast = () => {};
  mesh.userData = { decorative: true, decorativeVisual: true, derivedFrom: data.derivedFrom };
  const transform = new THREE.Object3D();
  const records = data.buildings.map(([, x, z, y, width, depth, height, angle]) => {
    transform.position.set(x, y + height / 2, z);
    transform.scale.set(width, height, depth);
    transform.rotation.y = -angle;
    transform.updateMatrix();
    const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
    const dx = (width * c + depth * s) / 2;
    const dz = (width * s + depth * c) / 2;
    return { x, z, dx, dz, matrix: transform.matrix.clone() };
  });
  const baseColor = material.color.clone();
  const duskScratch = new THREE.Color();
  let visibleChunks;
  function setLoadedChunks(entries) {
    const chunks = new Map();
    const size = data.chunkSize;
    for (const entry of entries) {
      if (entry.group?.visible === false) continue;
      chunks.set(entry.key, entry.worldBounds);
    }
    if (visibleChunks && chunks.size === visibleChunks.size &&
      [...chunks].every(([key, bounds]) => visibleChunks.has(key) && visibleChunks.get(key) === bounds)) return;
    visibleChunks = chunks;
    let count = 0;
    for (const { x, z, dx, dz, matrix } of records) {
      // Grid coverage hides streamed footprints including those crossing a tile seam.
      let covered = false;
      for (let iz = Math.floor((z - dz) / size); iz <= Math.floor((z + dz) / size) && !covered; iz++) {
        for (let ix = Math.floor((x - dx) / size); ix <= Math.floor((x + dx) / size); ix++) {
          if (chunks.has(ix + '_' + iz)) { covered = true; break; }
        }
      }
      if (covered) continue;
      // Streamed bounds may extend beyond their tile, for example a split landmark.
      for (const bounds of chunks.values()) {
        if (bounds && x + dx >= bounds.min.x && x - dx <= bounds.max.x &&
          z + dz >= bounds.min.z && z - dz <= bounds.max.z) { covered = true; break; }
      }
      if (!covered) mesh.setMatrixAt(count++, matrix);
    }
    mesh.count = count;
    mesh.visible = count > 0;
    mesh.instanceMatrix.needsUpdate = true;
  }
  setLoadedChunks([]);
  scene.add(mesh);

  return {
    mesh,
    sync(originX, originZ, entries, horizon, night, duskOptions = null) {
      mesh.position.set(-originX, 0, -originZ);
      material.color.copy(baseColor).multiplyScalar(1 - .88 * night).lerp(horizon, .34 + .12 * night);
      if (duskOptions?.duskTint !== undefined && (duskOptions.sunsetBand ?? 0) > 0.001) {
        if (typeof duskOptions.duskTint === 'number') duskScratch.setHex(duskOptions.duskTint);
        else duskScratch.copy(duskOptions.duskTint);
        material.color.lerp(duskScratch, Math.min(0.45, duskOptions.sunsetBand * 0.35));
      }
      setLoadedChunks(entries);
    },
    dispose() {
      scene.remove(mesh);
      mesh.dispose();
      geometry.dispose();
      material.dispose();
    },
  };
}

export async function loadFarSkyline(manifest, sourceSha256) {
  const response = await fetch('data/far-skyline.json');
  if (!response.ok) throw new Error('Far skyline HTTP ' + response.status);
  const data = await response.json();
  if (data.schemaVersion !== 1 || data.scope !== manifest.productionScope?.id ||
      data.chunkSize !== manifest.chunkSize ||
      data.derivedFrom?.chunksSha256 !== manifest.buildingExteriors?.chunksSha256 ||
      (sourceSha256 && data.derivedFrom?.sourceSha256 !== sourceSha256) ||
      !Array.isArray(data.buildings) || data.buildings.length * 12 > 400000) {
    throw new Error('Far skyline does not match this city snapshot');
  }
  return data;
}

export function createFarAtmospherePass(mainScene, mainCamera, sky) {
  const scene = new THREE.Scene();
  scene.name = 'far-atmosphere';
  scene.fog = mainScene.fog;
  mainScene.add(scene);
  const camera = new THREE.PerspectiveCamera();
  const beforeRender = mainScene.onBeforeRender, afterRender = mainScene.onAfterRender;
  let armed = false;
  let restore;

  // This hook runs once per outdoor render on the already-selected framebuffer
  // and tone curve, before Three submits the main scene. Keeping the far scene
  // under the main scene also lets the direct renderer bind its color grading.
  mainScene.onBeforeRender = (renderer, _scene, activeCamera) => {
    if (!armed || activeCamera !== mainCamera) return;
    armed = false;
    camera.copy(mainCamera, false);
    camera.near = FAR_SKYLINE_NEAR;
    camera.far = FAR_SKYLINE_FAR;
    camera.layers.enable(FAR_LAYER);
    camera.updateProjectionMatrix();

    const { autoClear, info, shadowMap } = renderer;
    const autoReset = info?.autoReset;
    const { autoUpdate, needsUpdate } = shadowMap;
    const background = mainScene.background;
    const skyLayers = sky.layers.mask;
    restore = () => {
      mainScene.background = background;
      renderer.autoClear = autoClear;
      if (autoReset) info.autoReset = autoReset;
      mainScene.add(sky);
      sky.layers.mask = skyLayers;
      restore = undefined;
    };
    scene.add(sky);
    sky.layers.set(FAR_LAYER);
    try {
      if (autoReset) {
        info.reset();
        info.autoReset = false;
      }
      renderer.autoClear = true;
      shadowMap.autoUpdate = shadowMap.needsUpdate = false;
      renderer.render(scene, camera);
      renderer.clearDepth();
    } finally {
      shadowMap.autoUpdate = autoUpdate;
      shadowMap.needsUpdate = needsUpdate;
    }
    mainScene.background = null;
    renderer.autoClear = false;
  };
  mainScene.onAfterRender = () => restore?.();

  return {
    scene,
    add(mesh) { mesh.layers.set(FAR_LAYER); scene.add(mesh); },
    draw(render) {
      armed = true;
      try { return render(); }
      finally {
        armed = false;
        restore?.();
      }
    },
    dispose() {
      mainScene.onBeforeRender = beforeRender;
      mainScene.onAfterRender = afterRender;
      mainScene.remove(scene);
    },
  };
}
