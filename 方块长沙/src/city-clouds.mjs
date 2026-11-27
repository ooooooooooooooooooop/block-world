import * as THREE from 'three';

// Expressive voxel cloud layer for atmospheric depth; purely visual, no factual sky claim.
const CLOUD_PALETTE = Object.freeze({
  day: Object.freeze({ color: 0xf7fbff, emissive: 0xdbeeff, emissiveIntensity: 0.22, opacity: 0.92 }),
  sunset: Object.freeze({ color: 0xffd2ad, emissive: 0xff9d66, emissiveIntensity: 0.34, opacity: 0.9 }),
  night: Object.freeze({ color: 0x354b6e, emissive: 0x1e2d48, emissiveIntensity: 0.28, opacity: 0.58 }),
});

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export function createCityClouds(scene, {
  cloudCount = 46,
  spread = 2200,
  altitude = 340,
  driftSpeed = 3.2,
} = {}) {
  const rand = seededRand(20261126);
  const parts = [];
  for (let i = 0; i < cloudCount; i += 1) {
    const cx = (rand() - 0.5) * spread;
    const cz = (rand() - 0.5) * spread;
    const cy = altitude + (rand() - 0.5) * 90;
    const mainW = 36 + rand() * 58;
    const mainD = 20 + rand() * 34;
    const mainH = 7 + rand() * 8;
    parts.push({ cx, cy, cz, ox: 0, oy: 0, oz: 0, sx: mainW, sy: mainH, sz: mainD });
    // Second upper puff for voxel silhouette
    const subCount = 1 + Math.floor(rand() * 2);
    for (let k = 0; k < subCount; k += 1) {
      parts.push({
        cx,
        cy,
        cz,
        ox: (rand() - 0.5) * mainW * 0.55,
        oy: mainH * (0.45 + rand() * 0.35),
        oz: (rand() - 0.5) * mainD * 0.45,
        sx: mainW * (0.42 + rand() * 0.32),
        sy: mainH * (0.65 + rand() * 0.45),
        sz: mainD * (0.48 + rand() * 0.35),
      });
    }
  }

  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const material = new THREE.MeshLambertMaterial({
    color: CLOUD_PALETTE.day.color,
    emissive: CLOUD_PALETTE.day.emissive,
    emissiveIntensity: CLOUD_PALETTE.day.emissiveIntensity,
    transparent: true,
    opacity: CLOUD_PALETTE.day.opacity,
    fog: true,
    depthWrite: false,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, parts.length);
  mesh.name = 'city-voxel-clouds';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  mesh.userData = { decorativeVisual: true, estimated: true, role: 'expressive-sky-clouds' };

  const dummy = new THREE.Object3D();
  let driftX = 0;
  let lastAnchorX = NaN;
  let lastAnchorZ = NaN;

  function applyMatrices(anchorX = 0, anchorZ = 0, originX = 0, originZ = 0) {
    const half = spread / 2;
    for (let i = 0; i < parts.length; i += 1) {
      const p = parts[i];
      let wx = p.cx + driftX - anchorX;
      let wz = p.cz - anchorZ;
      wx = ((((wx + half) % spread) + spread) % spread) - half + anchorX;
      wz = ((((wz + half) % spread) + spread) % spread) - half + anchorZ;
      dummy.position.set(wx + p.ox - originX, p.cy + p.oy, wz + p.oz - originZ);
      dummy.scale.set(p.sx, p.sy, p.sz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }

  applyMatrices(0, 0, 0, 0);
  scene.add(mesh);

  let mode = 'day';
  function setTime(value) {
    const palette = CLOUD_PALETTE[value];
    if (!palette) return;
    mode = value;
    material.color.setHex(palette.color);
    material.emissive.setHex(palette.emissive);
    material.emissiveIntensity = palette.emissiveIntensity;
    material.opacity = palette.opacity;
  }

  let accumDt = 0;
  function update(dt = 0, playerX = 0, playerZ = 0, originX = 0, originZ = 0) {
    if (!mesh.visible) return;
    const step = Math.max(0, Math.min(Number(dt) || 0, 0.25));
    driftX += step * driftSpeed;
    accumDt += step;
    const moved = !Number.isFinite(lastAnchorX) || Math.hypot(playerX - lastAnchorX, playerZ - lastAnchorZ) > 35;
    // Update cloud instance matrices at ~12Hz or when player moves significantly
    if (moved || accumDt >= 0.08) {
      accumDt = 0;
      lastAnchorX = playerX;
      lastAnchorZ = playerZ;
      applyMatrices(playerX, playerZ, originX, originZ);
    }
  }

  function setVisible(visible) {
    mesh.visible = Boolean(visible);
  }

  function dispose() {
    scene.remove(mesh);
    mesh.dispose();
    geometry.dispose();
    material.dispose();
  }

  return {
    mesh,
    setTime,
    update,
    setVisible,
    dispose,
    evidence: () => ({ mode, cloudCount, instanceCount: parts.length, visible: mesh.visible }),
  };
}
