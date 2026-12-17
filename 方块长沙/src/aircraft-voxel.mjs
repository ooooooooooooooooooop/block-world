import * as THREE from 'three';

const DEG_TO_RAD = Math.PI / 180;

function finiteOr(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function createVoxelPart(geometry, material, [x, y, z], name) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.name = name;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData = { renderDomain: 'dynamic-entity', authoredLocal: true };
  return mesh;
}

/**
 * Far-LOD voxel commercial airliner with emissive-only navigation, strobe,
 * anti-collision beacon, landing lights, and optional evening contrail plumes.
 * Zero PointLights, zero rAF loops, idempotent dispose().
 */
export function createAircraftVoxel(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const scale = Math.max(0.25, finiteOr(opts.scale, 1));
  const liveryColor = Number.isFinite(Number(opts.liveryColor)) ? Number(opts.liveryColor) : 0xc93038;

  const root = new THREE.Group();
  root.name = typeof opts.name === 'string' && opts.name ? opts.name : 'aircraft-voxel';
  root.scale.setScalar(scale);
  root.userData = { renderDomain: 'dynamic-entity', authoredLocal: true };

  const geometries = [];
  const materials = [];
  const trackGeo = (geo) => { geometries.push(geo); return geo; };
  const trackMat = (mat) => { materials.push(mat); return mat; };

  const hullMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf1f4f8, roughness: 0.45, metalness: 0.15 }));
  const bellyMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xcbd4de, roughness: 0.55, metalness: 0.2 }));
  const wingMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xdbe2ea, roughness: 0.5, metalness: 0.22 }));
  const engineMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x3b444f, roughness: 0.5, metalness: 0.4 }));
  const liveryMat = trackMat(new THREE.MeshStandardMaterial({ color: liveryColor, roughness: 0.42, metalness: 0.15 }));
  const cockpitMat = trackMat(new THREE.MeshStandardMaterial({
    color: 0x1c2b3a,
    emissive: 0x26445d,
    emissiveIntensity: 0.25,
    roughness: 0.2,
    metalness: 0.4,
  }));

  const makeLightMat = (color) => trackMat(new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0,
    roughness: 0.2,
    metalness: 0.0,
    toneMapped: false,
  }));

  const navPortMat = makeLightMat(0xff2a2a);
  const navStarboardMat = makeLightMat(0x26e65a);
  const tailWhiteMat = makeLightMat(0xf4f7ff);
  const strobeMat = makeLightMat(0xffffff);
  const beaconMat = makeLightMat(0xff1e1e);
  const landingMat = makeLightMat(0xfff3d6);
  const contrailMat = trackMat(new THREE.MeshBasicMaterial({
    color: 0xf8e9dc,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  }));

  // Fuselage (nose points -Z)
  root.add(createVoxelPart(trackGeo(new THREE.BoxGeometry(3.4, 3.2, 26)), hullMat, [0, 0.2, 0], 'fuselage-main'));
  root.add(createVoxelPart(trackGeo(new THREE.BoxGeometry(2.8, 1.0, 22)), bellyMat, [0, -1.35, 0.5], 'fuselage-belly'));
  root.add(createVoxelPart(trackGeo(new THREE.BoxGeometry(2.8, 2.6, 4.2)), hullMat, [0, 0.05, -14.8], 'nose-cone'));
  root.add(createVoxelPart(trackGeo(new THREE.BoxGeometry(1.8, 1.6, 2.2)), hullMat, [0, -0.2, -17.6], 'nose-tip'));
  root.add(createVoxelPart(trackGeo(new THREE.BoxGeometry(2.5, 0.95, 1.8)), cockpitMat, [0, 0.95, -13.9], 'cockpit-glass'));

  // Airline cheatline stripe
  root.add(createVoxelPart(trackGeo(new THREE.BoxGeometry(3.46, 0.42, 22)), liveryMat, [0, 0.25, 0.5], 'livery-stripe'));

  // Swept voxel wings (port -X, starboard +X)
  for (const side of [-1, 1]) {
    root.add(createVoxelPart(trackGeo(new THREE.BoxGeometry(5.5, 0.6, 6.2)), wingMat, [side * 4.3, -0.35, -0.5], `wing-inner-${side}`));
    root.add(createVoxelPart(trackGeo(new THREE.BoxGeometry(6.0, 0.45, 4.4)), wingMat, [side * 9.5, -0.15, 1.6], `wing-mid-${side}`));
    root.add(createVoxelPart(trackGeo(new THREE.BoxGeometry(4.6, 0.32, 2.6)), wingMat, [side * 14.3, 0.08, 3.6], `wing-outer-${side}`));
    root.add(createVoxelPart(trackGeo(new THREE.BoxGeometry(0.45, 1.35, 1.5)), liveryMat, [side * 16.5, 0.72, 4.3], `winglet-${side}`));
    // Underwing turbofan nacelles
    root.add(createVoxelPart(trackGeo(new THREE.BoxGeometry(1.85, 1.85, 3.8)), engineMat, [side * 6.2, -1.55, -1.2], `engine-${side}`));
    root.add(createVoxelPart(trackGeo(new THREE.BoxGeometry(1.9, 1.9, 0.45)), hullMat, [side * 6.2, -1.55, -3.15], `engine-cowling-${side}`));
  }

  // Tail assembly
  root.add(createVoxelPart(trackGeo(new THREE.BoxGeometry(2.4, 2.4, 5.2)), hullMat, [0, 0.3, 15.0], 'tail-cone'));
  root.add(createVoxelPart(trackGeo(new THREE.BoxGeometry(0.55, 5.8, 4.4)), liveryMat, [0, 3.8, 14.6], 'vertical-stabilizer'));
  root.add(createVoxelPart(trackGeo(new THREE.BoxGeometry(10.8, 0.35, 2.8)), wingMat, [0, 0.7, 15.4], 'horizontal-stabilizer'));

  // Emissive-only lights (0 PointLight)
  const navGeo = trackGeo(new THREE.BoxGeometry(0.48, 0.48, 0.56));
  const strobeGeo = trackGeo(new THREE.BoxGeometry(0.42, 0.42, 0.42));
  const beaconGeo = trackGeo(new THREE.BoxGeometry(0.52, 0.46, 0.52));
  const landingGeo = trackGeo(new THREE.BoxGeometry(0.55, 0.4, 0.35));

  root.add(createVoxelPart(navGeo, navPortMat, [-16.75, 0.15, 3.8], 'light-nav-port'));
  root.add(createVoxelPart(navGeo, navStarboardMat, [16.75, 0.15, 3.8], 'light-nav-starboard'));
  root.add(createVoxelPart(navGeo, tailWhiteMat, [0, 1.0, 17.7], 'light-nav-tail'));
  root.add(createVoxelPart(strobeGeo, strobeMat, [-16.75, 0.15, 4.5], 'light-strobe-port'));
  root.add(createVoxelPart(strobeGeo, strobeMat, [16.75, 0.15, 4.5], 'light-strobe-starboard'));
  root.add(createVoxelPart(beaconGeo, beaconMat, [0, 1.95, 1.5], 'light-beacon-top'));
  root.add(createVoxelPart(beaconGeo, beaconMat, [0, -1.95, 1.5], 'light-beacon-bottom'));
  root.add(createVoxelPart(landingGeo, landingMat, [0, -1.35, -15.6], 'light-landing-nose'));

  // Contrail plumes (scaled along +Z behind engines)
  const contrailGeo = trackGeo(new THREE.BoxGeometry(1.1, 0.9, 1));
  const contrails = [-1, 1].map(side => {
    const mesh = createVoxelPart(contrailGeo, contrailMat, [side * 6.2, -1.55, 18], `contrail-${side}`);
    mesh.visible = false;
    root.add(mesh);
    return mesh;
  });

  let disposed = false;

  function update(flightState) {
    if (disposed || !flightState || typeof flightState !== 'object') return;
    const pos = flightState.position;
    if (pos && typeof pos === 'object') {
      root.position.set(
        finiteOr(pos.x, root.position.x),
        finiteOr(pos.y, root.position.y),
        finiteOr(pos.z, root.position.z),
      );
    }
    const headingDeg = finiteOr(flightState.headingDeg, 0);
    const pitchDeg = finiteOr(flightState.pitchDeg, 0);
    root.rotation.order = 'YXZ';
    root.rotation.y = -headingDeg * DEG_TO_RAD;
    root.rotation.x = pitchDeg * DEG_TO_RAD;

    const lights = flightState.lights && typeof flightState.lights === 'object' ? flightState.lights : {};
    navPortMat.emissiveIntensity = finiteOr(lights.navPortRed?.intensity, 0.8) * 2.2;
    navStarboardMat.emissiveIntensity = finiteOr(lights.navStarboardGreen?.intensity, 0.8) * 2.2;
    tailWhiteMat.emissiveIntensity = finiteOr(lights.tailWhite?.intensity, 0.8) * 1.8;
    strobeMat.emissiveIntensity = lights.strobe?.active ? finiteOr(lights.strobe.intensity, 1) * 4.5 : 0;
    beaconMat.emissiveIntensity = lights.beacon?.active ? finiteOr(lights.beacon.intensity, 1) * 3.8 : 0;
    landingMat.emissiveIntensity = lights.landing?.active ? finiteOr(lights.landing.intensity, 1) * 2.6 : 0;

    const contrail = flightState.contrail && typeof flightState.contrail === 'object' ? flightState.contrail : null;
    const contrailOpacity = contrail?.active ? Math.max(0, Math.min(1, finiteOr(contrail.opacity, 0))) : 0;
    const contrailLen = contrail?.active ? Math.max(1, finiteOr(contrail.lengthMeters, 120)) / scale : 1;
    contrailMat.opacity = contrailOpacity;
    for (const mesh of contrails) {
      mesh.visible = contrailOpacity > 0.01;
      mesh.scale.z = contrailLen;
      mesh.position.z = 4 + contrailLen * 0.5;
    }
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
