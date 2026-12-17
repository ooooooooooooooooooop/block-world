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
export const MIN_CLOUD_BOTTOM_ALTITUDE = 350;

export function createCityClouds(scene, {
  cloudCount = 72,
  altitude = DEFAULT_CLOUD_ALTITUDE,
  driftSpeed = 3.2,
} = {}) {
  const rand = seededRand(20261126);
  const parts = [];
  const centres = [];
  for (let i = 0; i < cloudCount; i += 1) {
    const angle = (i + rand()) * Math.PI * 2 / cloudCount;
    const radius = 1800 + rand() * 2700;
    const cx = Math.cos(angle) * radius;
    const cz = Math.sin(angle) * radius;
    const width = 122 + rand() * 179;
    const depth = width * (.48 + .26 * rand());
    const step = 15 + rand() * 13;
    const summit = .8 + rand() * .5;
    const minY = Math.max(MIN_CLOUD_BOTTOM_ALTITUDE + 24, radius * Math.tan(5 * Math.PI / 180) + 28);
    const maxY = Math.min(850, radius * Math.tan(25 * Math.PI / 180) - 48);
    const nominalY = THREE.MathUtils.clamp(altitude, minY, maxY);
    const cy = THREE.MathUtils.lerp(nominalY, minY + (maxY - minY) * rand(), .8);
    centres.push({x:cx,y:cy,z:cz});
    const addPuff = (x, y, z, w, h, d) => {
      const jitter = (rand() - .5) * .045;
      parts.push({
        x: cx + (x + jitter) * width, y: cy + y * step, z: cz + (z - jitter) * depth,
        width: w * width, height: h * step, depth: d * depth,
        tint: y < 0 ? 0xc4d3e9 : y < .48 ? 0xe7eef7 : 0xffffff,
      });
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
  const normals = geometry.getAttribute('normal');
  const colors = [];
  const face = new THREE.Color();
  for (let i = 0; i < normals.count; i++) {
    const y = normals.getY(i);
    const x = normals.getX(i);
    face.setHex(y > 0 ? 0xffffff : y < 0 ? 0x9eafc9 : x < 0 ? 0xc6d5e7 : 0xdbe5ef);
    colors.push(face.r, face.g, face.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  const dayCloud = resolveCityLighting('day').cloud;
  const material = new THREE.MeshLambertMaterial({
    color: dayCloud.color,
    emissive: dayCloud.emissive,
    emissiveIntensity: dayCloud.emissiveIntensity,
    opacity: dayCloud.opacity,
    vertexColors: true,
    fog: false,
  });
  // Faces carry solid, authored shading because the far scene owns no local lights.
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace(
      'reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance',
      'diffuseColor.rgb + totalEmissiveRadiance'
    );
  };
  const mesh = new THREE.InstancedMesh(geometry, material, parts.length);
  mesh.name = 'city-voxel-clouds';
  mesh.frustumCulled = false;
  mesh.userData = { decorativeVisual: true, estimated: true, role: 'expressive-sky-clouds' };
  mesh.raycast = () => {};
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  parts.forEach((part, i) => {
    dummy.position.set(part.x, part.y, part.z);
    dummy.scale.set(part.width, part.height, part.depth);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    mesh.setColorAt(i, tint.setHex(part.tint));
  });
  mesh.instanceMatrix.needsUpdate = true;
  scene.add(mesh);

  let mode = 'day';
  let angle = 0;
  const skyTint = new THREE.Color();
  function setTime(value, weather = 'clear') {
    const palette = resolveCityLighting(value, weather);
    if (!palette) return;
    mode = value;
    material.color.setHex(palette.cloud.color);
    // Three forces opaque output alpha to one. Retain the palette's opacity
    // field for callers and use it for the sky tint rather than blending draws.
    material.opacity = palette.cloud.opacity;
    material.emissive.setHex(palette.cloud.emissive).lerp(skyTint.setHex(palette.top), 1 - palette.cloud.opacity);
    material.emissiveIntensity = palette.cloud.emissiveIntensity;
  }

  function setLightingSample(sample) {
    if (!sample?.palette?.cloud) return;
    mode = sample.time;
    const palette = sample.palette.cloud;
    material.color.copy(palette.color);
    material.opacity = palette.opacity;
    material.emissive.copy(palette.emissive).lerp(sample.palette.top, 1 - palette.opacity);
    material.emissiveIntensity = palette.emissiveIntensity;
    if (sample.palette.cloudUnderTint !== undefined && (sample.palette.sunsetBand ?? 0) > 0.001) {
      const underTint = sample.palette.cloudUnderTint;
      if (typeof underTint === 'number') skyTint.setHex(underTint);
      else skyTint.copy(underTint);
      const bandWeight = Math.min(1, Math.max(0, sample.palette.sunsetBand));
      material.emissive.lerp(skyTint, 0.55 * bandWeight);
      material.emissiveIntensity = palette.emissiveIntensity + 0.22 * bandWeight;
    }
  }

  function update(dt = 0, playerX = 0, playerZ = 0, originX = 0, originZ = 0, groundY = 0) {
    angle = (angle + Math.max(0, Math.min(Number(dt) || 0, .25)) * driftSpeed / 3150) % (2 * Math.PI);
    mesh.rotation.y = angle;
    mesh.position.set(playerX - originX, groundY, playerZ - originZ);
  }

  return {
    mesh,
    setTime,
    setLightingSample,
    update,
    setVisible(visible) { mesh.visible = Boolean(visible); },
    dispose() {
      scene.remove(mesh);
      mesh.dispose();
      geometry.dispose();
      material.dispose();
    },
    evidence: () => ({
      mode, cloudCount, instanceCount: parts.length, visible: mesh.visible,
      centres: centres.map(centre => ({...centre})),
    }),
  };
}
