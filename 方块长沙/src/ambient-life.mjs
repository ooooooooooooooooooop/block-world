import * as THREE from 'three';

const GRID = 10;
const SKY_GRID = 52;
const CAPACITY = 256;
const TAU = 2 * Math.PI;
const { smoothstep } = THREE.MathUtils;
const colors = {
  leaf: new THREE.Color(0xb59846), mote: new THREE.Color(0xe5cb99),
  plumage: new THREE.Color(0xf8f2dc), wing: new THREE.Color(0xe9eff4),
  bill: new THREE.Color(0xc5a15d),
};

function seed(x, z, salt) {
  const h = Math.imul(x, 73856093) ^ Math.imul(z, 19349663) ^ Math.imul(salt, 83492791);
  return (Math.imul(h ^ h >>> 16, 0x45d9f3b) >>> 0) / 4294967296;
}

export function createAmbientLife(scene, sampleSite, motionPreference) {
  const geometry = new THREE.BoxGeometry();
  const position = geometry.attributes.position;
  const normal = geometry.attributes.normal;
  const shades = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    shades.fill(normal.getY(i) > 0 ? 1 : normal.getY(i) < 0 ? .58 : .82, i * 3, i * 3 + 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(shades, 3));
  const material = new THREE.MeshBasicMaterial({ vertexColors: true });
  const mesh = new THREE.InstancedMesh(geometry, material, CAPACITY);
  mesh.name = 'ambient-life-particles';
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  mesh.count = 0;
  mesh.visible = false;
  scene.add(mesh);

  const part = new THREE.Object3D();
  const offset = new THREE.Vector3();
  const sites = new Map();
  let lastRevision, lastX, lastZ, disposed = false;

  function site(ix, iz, grid) {
    const key = `${grid}/${ix}/${iz}`;
    if (!sites.has(key)) {
      const x = (ix + .2 + .6 * seed(ix, iz, 1)) * grid;
      const z = (iz + .2 + .6 * seed(ix, iz, 2)) * grid;
      sites.set(key, { x, z, ...sampleSite(x, z, grid === SKY_GRID) });
    }
    return sites.get(key);
  }

  function sync({ x, z, originX = 0, originZ = 0, seconds = 0, revision = 0,
    time = 'day', weather = 'clear', quality = 'medium', interior = false, reducedMotion = false }) {
    mesh.count = 0;
    mesh.visible = false;
    if (disposed || interior || reducedMotion || motionPreference?.matches ||
        weather !== 'clear' || time === 'night' || ![x, z, originX, originZ, seconds].every(Number.isFinite)) return;
    const ix = Math.floor(x / GRID), iz = Math.floor(z / GRID);
    if (revision !== lastRevision || ix !== lastX || iz !== lastZ) {
      sites.clear();
      lastRevision = revision;
      lastX = ix;
      lastZ = iz;
    }
    const low = quality === 'low';
    function emit(px, py, pz, sx, sy, sz, rx, ry, rz, color) {
      if (mesh.count >= CAPACITY) return;
      part.position.set(px - originX, py, pz - originZ);
      part.rotation.set(rx, ry, rz, 'YXZ');
      part.scale.set(sx, sy, sz);
      part.updateMatrix();
      mesh.setMatrixAt(mesh.count, part.matrix);
      mesh.setColorAt(mesh.count++, color);
    }

    for (let j = iz - 4; j <= iz + 4; j++) for (let i = ix - 4; i <= ix + 4; i++) {
      const random = seed(i, j, 3);
      if (low && random > .42) continue;
      const anchor = site(i, j, GRID);
      if (!Number.isFinite(anchor.y)) continue;
      const phase = seconds * (.58 + random * .25) + random * TAU;
      const px = anchor.x + 2.9 * Math.sin(phase * .71);
      const pz = anchor.z + 2.2 * Math.cos(phase * .59);
      const fade = 1 - smoothstep(Math.hypot(px - x, pz - z), 25, 35);
      if (!fade) continue;
      const leaf = random < (anchor.green ? .72 : .11);
      const s = (leaf ? .14 + random * .09 : .038 + random * .028) * fade;
      const height = leaf ? 1.9 + 1.1 * Math.sin(phase) : 1.65 + 1.15 * Math.sin(phase);
      emit(px, anchor.y + height, pz, s, s * (leaf ? .2 : 1), s * (leaf ? .68 : 1),
        phase, phase * .7, phase * .63, leaf ? colors.leaf : colors.mote);
    }

    const minSkyX = Math.floor((x - 115) / SKY_GRID), maxSkyX = Math.floor((x + 115) / SKY_GRID);
    const minSkyZ = Math.floor((z - 115) / SKY_GRID), maxSkyZ = Math.floor((z + 115) / SKY_GRID);
    for (let j = minSkyZ; j <= maxSkyZ; j++) for (let i = minSkyX; i <= maxSkyX; i++) {
      const anchor = site(i, j, SKY_GRID);
      if (!anchor.open || !Number.isFinite(anchor.y)) continue;
      const random = seed(i, j, 4);
      for (let n = 0; n < (low ? 1 : 3); n++) {
        const a = seconds * .13 + random * TAU - n * .20;
        const px = anchor.x + 17 * Math.cos(a) + n * 1.7;
        const pz = anchor.z + 13 * Math.sin(a) + n * 1.3;
        const distance = Math.hypot(px - x, pz - z);
        const scale = smoothstep(distance, 51, 59) * (1 - smoothstep(distance, 84, 95));
        if (!scale) continue;
        const py = anchor.y + 20 + random * 13 + 2 * Math.sin(a * 2) + n * .5;
        const yaw = Math.atan2(-17 * Math.sin(a), 13 * Math.cos(a));
        const flap = .19 + .37 * Math.sin(seconds * 5 + n) * (.5 + .5 * Math.sin(a * 2));
        const birdPart = (dx, dy, dz, sx, sy, sz, roll, color) => {
          offset.set(dx * scale, dy * scale, dz * scale).applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
          emit(px + offset.x, py + offset.y, pz + offset.z, sx * scale, sy * scale,
            sz * scale, 0, yaw, roll, color);
        };
        // Estimated small gull silhouette. Cornell Lab's black-headed gull
        // reference gives 0.37–0.43 m length and 0.94–1.10 m wingspan.
        birdPart(0, 0, 0, .12, .116, .32, 0, colors.plumage);
        birdPart(0, .045, .14, .085, .082, .125, 0, colors.plumage);
        birdPart(0, .036, .214, .034, .031, .064, 0, colors.bill);
        for (const side of [-1, 1]) {
          birdPart(side * (.046 + .238 * Math.cos(flap)), .025 + .238 * Math.sin(flap),
            -.031, .476, .037, .135, side * flap, colors.wing);
        }
      }
    }
    mesh.visible = mesh.count > 0;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  return {
    sync,
    dispose() {
      if (disposed) return;
      disposed = true;
      mesh.visible = false;
      mesh.count = 0;
      mesh.removeFromParent();
      mesh.dispose();
      geometry.dispose();
      material.dispose();
      sites.clear();
    },
  };
}
