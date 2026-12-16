import * as THREE from 'three';
import { resolveCityLighting } from './city-lighting.mjs';

// Expressive voxel cloud layer for atmospheric depth; purely visual, no factual sky claim.

function seededRand(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export const DEFAULT_CLOUD_ALTITUDE = 620;
export const MIN_CLOUD_BOTTOM_ALTITUDE = 565;

export function createCityClouds(scene, {
  cloudCount = 46,
  spread = 2200,
  altitude = DEFAULT_CLOUD_ALTITUDE,
  driftSpeed = 3.2,
} = {}) {
  const rand = seededRand(20261126);
  const parts = [];
  const baseAltitude = Math.max(altitude, MIN_CLOUD_BOTTOM_ALTITUDE + 45);
  for (let i = 0; i < cloudCount; i += 1) {
    const cx = (rand() - 0.5) * spread;
    const cz = (rand() - 0.5) * spread;
    const width = 74 + rand() * 64;
    const depth = 43 + rand() * 38;
    const step = 7 + rand() * 8;
    const summit = 0.8 + rand() * 0.5;
    const minCenterY = MIN_CLOUD_BOTTOM_ALTITUDE + 0.69 * step;
    const cy = Math.max(minCenterY, baseAltitude + (rand() - 0.5) * 70);
    const addPuff = (x, y, z, w, h, d) => {
      const drift = (rand() - 0.5) * 0.055;
      parts.push({ cx, cy, cz,
        ox: (x + drift) * width, oy: y * step, oz: (z - drift) * depth,
        sx: w * width, sy: h * step, sz: d * depth,
        tint: y < 0 ? 0xb2c4df : y < 0.48 ? 0xe0e9f4 : 0xffffff });
    };
    // Opaque lobes penetrate one another with offset faces. No coplanar
    // cell boundaries cross the lit underside.
    addPuff(0, 0, 0, 1, 0.93, 0.74);
    addPuff(-0.31, 0.12, 0.11, 0.63, 0.83, 0.66);
    addPuff(0.33, 0.18, -0.11, 0.60, 0.78, 0.67);
    addPuff(-0.13, -0.28, 0.23, 0.53, 0.78, 0.55);
    addPuff(0.08, 0.07, -0.24, 0.68, 0.74, 0.55);
    addPuff(-0.18, 0.51, 0.06, 0.65, 0.81, 0.68);
    addPuff(0.24, 0.58, -0.10, 0.49, 0.88, 0.53);
    addPuff(-0.04, 0.46 + 0.32 * summit, -0.04, 0.44, 0.78, 0.43);
    addPuff(0.13, summit, -0.09, 0.29, 0.68, 0.31);
    addPuff(-0.34, 0.31, 0.15, 0.32, 0.58, 0.40);
    addPuff(0.32, 0.72, -0.05, 0.30, 0.48, 0.36);
    addPuff(-0.27, -0.27, -0.12, 0.52, 0.68, 0.58);
  }

  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const dayCloud = resolveCityLighting('day').cloud;
  const material = new THREE.MeshLambertMaterial({
    color: dayCloud.color,
    emissive: dayCloud.emissive,
    emissiveIntensity: dayCloud.emissiveIntensity,
    opacity: dayCloud.opacity,
    transparent: true,
    depthWrite: false,
    fog: true,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, parts.length);
  mesh.name = 'city-voxel-clouds';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  mesh.userData = { decorativeVisual: true, estimated: true, role: 'expressive-sky-clouds' };
  const tint=new THREE.Color();
  parts.forEach((part,i)=>mesh.setColorAt(i,tint.setHex(part.tint)));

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
  const skyTint = new THREE.Color();
  function setTime(value, weather = 'clear') {
    const palette = resolveCityLighting(value, weather);
    if (!palette) return;
    mode = value;
    material.color.setHex(palette.cloud.color);
    // Preserve weather attenuation without sorting individual opaque lobes.
    material.opacity = palette.cloud.opacity;
    material.emissive.setHex(palette.cloud.emissive).lerp(skyTint.setHex(palette.top), 1 - material.opacity);
    material.emissiveIntensity = palette.cloud.emissiveIntensity;
  }

  function setLightingSample(sample) {
    mode = sample.time;
    const palette = sample.palette.cloud;
    material.color.copy(palette.color);
    material.opacity = palette.opacity;
    material.emissive.copy(palette.emissive).lerp(sample.palette.top, 1 - material.opacity);
    material.emissiveIntensity = palette.emissiveIntensity;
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
    setLightingSample,
    update,
    setVisible,
    dispose,
    evidence: () => ({ mode, cloudCount, instanceCount: parts.length, visible: mesh.visible }),
  };
}
