import * as THREE from 'three';

function finiteOr(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function createPart(geometry, material, [x, y, z], name) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.name = name;
  mesh.userData = { renderDomain: 'dynamic-entity', authoredLocal: true };
  return mesh;
}

/**
 * Changsha Maglev Express red-and-white 3-car voxel trainset.
 * Zero PointLights, zero rAF, idempotent dispose().
 */
export function createMaglevVoxel(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const cars = Math.max(1, Math.min(4, Math.trunc(finiteOr(opts.cars, 3))));
  const scale = Math.max(0.25, finiteOr(opts.scale, 1));

  const root = new THREE.Group();
  root.name = typeof opts.name === 'string' && opts.name ? opts.name : 'maglev-voxel';
  root.scale.setScalar(scale);
  root.userData = { renderDomain: 'dynamic-entity', authoredLocal: true };

  const geometries = [];
  const materials = [];
  const trackGeo = (geo) => { geometries.push(geo); return geo; };
  const trackMat = (mat) => { materials.push(mat); return mat; };

  // Changsha Maglev Express iconic red-white-black livery
  const whiteMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf4f5f7, roughness: 0.35, metalness: 0.15 }));
  const redMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xd4222f, roughness: 0.38, metalness: 0.18 }));
  const skirtMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x262b33, roughness: 0.65, metalness: 0.35 }));
  const roofPodMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xd5dbe2, roughness: 0.5, metalness: 0.2 }));
  const couplerMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1b1f24, roughness: 0.7, metalness: 0.4 }));

  const windowMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x1c2834,
    emissive: 0xffd79a,
    emissiveIntensity: 0.18,
    roughness: 0.18,
    metalness: 0.35,
  }));

  const headLightMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xfff8e6,
    emissive: 0xfff2cc,
    emissiveIntensity: 1.4,
    toneMapped: false,
  }));

  const tailLightMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xff2b38,
    emissive: 0xff2030,
    emissiveIntensity: 1.2,
    toneMapped: false,
  }));

  const destBoardMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0xf5b854,
    emissive: 0xf5a623,
    emissiveIntensity: 0.85,
    toneMapped: false,
  }));

  const carLength = 15.2;
  const carGap = 0.75;
  const carWidth = 3.55;
  const carHeight = 3.15;
  const totalStep = carLength + carGap;
  const startZ = -((cars - 1) * totalStep) / 2;

  const bodyGeo = trackGeo(new THREE.BoxGeometry(carWidth, carHeight, carLength));
  const skirtGeo = trackGeo(new THREE.BoxGeometry(carWidth + 0.16, 0.72, carLength - 0.3));
  const stripeGeo = trackGeo(new THREE.BoxGeometry(carWidth + 0.06, 0.42, carLength - 0.1));
  const windowBandGeo = trackGeo(new THREE.BoxGeometry(carWidth + 0.05, 0.96, carLength - 1.6));
  const roofHvacGeo = trackGeo(new THREE.BoxGeometry(2.1, 0.34, 3.4));
  const gangwayGeo = trackGeo(new THREE.BoxGeometry(2.65, 2.4, carGap + 0.25));

  for (let i = 0; i < cars; i++) {
    const cz = startZ + i * totalStep;
    const isFront = i === 0;
    const isRear = i === cars - 1;

    // Lower magnetic bogie/skirt straddling the beam
    root.add(createPart(skirtGeo, skirtMat, [0, 0.46, cz], `car-${i}-skirt`));
    // Main white car body
    root.add(createPart(bodyGeo, whiteMat, [0, 2.25, cz], `car-${i}-body`));
    // Crimson waist stripe
    root.add(createPart(stripeGeo, redMat, [0, 1.45, cz], `car-${i}-stripe`));
    // Panoramic dark window band
    root.add(createPart(windowBandGeo, windowMat, [0, 2.55, cz], `car-${i}-windows`));

    // Rooftop HVAC pods
    for (const podOffset of [-3.6, 3.6]) {
      root.add(createPart(roofHvacGeo, roofPodMat, [0, 3.98, cz + podOffset], `car-${i}-hvac-${podOffset}`));
    }

    // Articulated gangway bellows between cars
    if (i < cars - 1) {
      root.add(createPart(gangwayGeo, couplerMat, [0, 2.15, cz + totalStep * 0.5], `gangway-${i}`));
    }

    // Aerodynamic red nose & tail cabs
    if (isFront) {
      const noseZ = cz - carLength / 2;
      root.add(createPart(trackGeo(new THREE.BoxGeometry(carWidth - 0.3, 2.5, 2.1)), redMat, [0, 2.0, noseZ - 1.0], 'front-nose-mid'));
      root.add(createPart(trackGeo(new THREE.BoxGeometry(carWidth - 0.9, 1.5, 1.5)), redMat, [0, 1.5, noseZ - 2.6], 'front-nose-tip'));
      root.add(createPart(trackGeo(new THREE.BoxGeometry(carWidth - 0.6, 0.95, 1.1)), windowMat, [0, 2.85, noseZ - 0.6], 'front-windshield'));
      root.add(createPart(trackGeo(new THREE.BoxGeometry(1.4, 0.24, 0.14)), destBoardMat, [0, 3.48, noseZ - 0.1], 'front-dest-board'));
      for (const sx of [-1.05, 1.05]) {
        root.add(createPart(trackGeo(new THREE.BoxGeometry(0.45, 0.24, 0.2)), headLightMat, [sx, 1.35, noseZ - 3.35], `headlight-${sx}`));
      }
    }
    if (isRear) {
      const tailZ = cz + carLength / 2;
      root.add(createPart(trackGeo(new THREE.BoxGeometry(carWidth - 0.3, 2.5, 2.1)), redMat, [0, 2.0, tailZ + 1.0], 'rear-nose-mid'));
      root.add(createPart(trackGeo(new THREE.BoxGeometry(carWidth - 0.9, 1.5, 1.5)), redMat, [0, 1.5, tailZ + 2.6], 'rear-nose-tip'));
      root.add(createPart(trackGeo(new THREE.BoxGeometry(carWidth - 0.6, 0.95, 1.1)), windowMat, [0, 2.85, tailZ + 0.6], 'rear-windshield'));
      for (const sx of [-1.05, 1.05]) {
        root.add(createPart(trackGeo(new THREE.BoxGeometry(0.45, 0.24, 0.2)), tailLightMat, [sx, 1.35, tailZ + 3.35], `taillight-${sx}`));
      }
    }
  }

  let disposed = false;

  function update(state = {}) {
    if (disposed || !state || typeof state !== 'object') return;
    const isNight = Boolean(state.night);
    const reverse = state.direction === 'inbound' || state.reverse === true;
    windowMat.emissiveIntensity = isNight ? 0.65 : 0.18;
    headLightMat.emissiveIntensity = reverse ? 0.35 : (isNight ? 2.4 : 1.3);
    tailLightMat.emissiveIntensity = reverse ? (isNight ? 2.4 : 1.3) : 1.1;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    root.parent?.remove(root);
    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
  }

  return {
    root,
    update,
    dispose,
    isDisposed: () => disposed,
  };
}
