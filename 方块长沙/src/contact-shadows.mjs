import * as THREE from 'three';
import { CHARACTER_BODY } from './character.mjs';

const LIFT = .025;
const SAMPLE_STEP = .35;
const NPC_RESAMPLE_DISTANCE_SQ = .05 ** 2;
const NPC_GRADE_DISTANCE_SQ = 25 ** 2;
const OPACITY = { day: .64, sunset: .43, night: .29 };

export function contactGrade(x, y, z, surfaceAt) {
  const axis = (dx, dz) => {
    const plus = surfaceAt(x + dx, z + dz, y);
    const minus = surfaceAt(x - dx, z - dz, y);
    const nearby = value => Number.isFinite(value) && Math.abs(value - y) <= .22;
    if (nearby(plus) && nearby(minus)) return (plus - minus) / (2 * SAMPLE_STEP);
    if (nearby(plus)) return (plus - y) / SAMPLE_STEP;
    if (nearby(minus)) return (y - minus) / SAMPLE_STEP;
    return 0;
  };
  return { gradeX: axis(SAMPLE_STEP, 0), gradeZ: axis(0, SAMPLE_STEP) };
}

export function contactOpacity(time, weather, sunIntensity, lightBlend) {
  const daylight = THREE.MathUtils.clamp(sunIntensity / 2, 0, 1);
  const opacity = lightBlend
    ? THREE.MathUtils.lerp(OPACITY[lightBlend.a], OPACITY[lightBlend.b], lightBlend.weight)
    : OPACITY[time];
  return opacity * (.78 + .22 * daylight) * (weather === 'rain' ? .96 : weather === 'clear' ? 1 : .8);
}

export function createContactShadows(worldRoot, dynamicCapacity) {
  const geometry = new THREE.PlaneGeometry().rotateX(-Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true,
    polygonOffsetFactor: -1, polygonOffsetUnits: -2, fog: true,
    blending: THREE.MultiplyBlending, premultipliedAlpha: true, toneMapped: false,
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      strength: { value: 0 }, shadowWeight: { value: 0 },
      shadowMatrix: { value: new THREE.Matrix4() },
      transmission: { value: new THREE.Vector3(.09, .12, .15) },
    },
    vertexShader: `
      #include <fog_pars_vertex>
      varying vec2 ellipse;
      varying vec3 shadowPosition;
      uniform mat4 shadowMatrix;
      void main() {
        ellipse = uv * 2.0 - 1.0;
        vec4 worldPosition = modelMatrix * instanceMatrix * vec4(position, 1.0);
        shadowPosition = (shadowMatrix * worldPosition).xyz;
        vec4 mvPosition = viewMatrix * worldPosition;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      #include <fog_pars_fragment>
      varying vec2 ellipse;
      varying vec3 shadowPosition;
      uniform float strength;
      uniform float shadowWeight;
      uniform vec3 transmission;
      void main() {
        float radial = 1.0 - smoothstep(0.30, 1.0, length(ellipse));
        vec3 edge = min(shadowPosition, 1.0 - shadowPosition);
        float inside = smoothstep(0.0, 0.13, min(edge.x, min(edge.y, edge.z)));
        float alpha = radial * radial * strength * (1.0 - inside * shadowWeight);
        alpha *= 1.0 + 0.18 * (1.0 - smoothstep(0.0, 0.55, length(ellipse)));
        #ifdef USE_FOG
          #ifdef FOG_EXP2
            alpha *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
          #else
            alpha *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
          #endif
        #endif
        gl_FragColor = vec4(transmission * alpha, alpha);
      }`,
  });
  const createBatch = (name, capacity) => {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.name = 'contact-shadow-' + name;
    mesh.userData.decorativeVisual = true;
    mesh.raycast = () => {};
    mesh.count = 0;
    mesh.visible = false;
    worldRoot.add(mesh);
    return mesh;
  };
  const movers = createBatch('movers', dynamicCapacity);
  movers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  let trees = null, treesDirty = false, disposed = false;
  const owners = new Map();
  let npcSamples = new WeakMap();
  let lastSurfaceAt, lastSurfaceRevision;
  const matrix = new THREE.Matrix4();
  const write = (mesh, x, y, z, yaw, width, length, gradeX, gradeZ) => {
    if (![x, y, z, yaw, width, length, gradeX, gradeZ].every(Number.isFinite)) return;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    // Shear the plane onto the support grade while keeping the footprint in XZ.
    matrix.set(
      c * width, 0, s * length, x,
      (c * gradeX - s * gradeZ) * width, 1, (s * gradeX + c * gradeZ) * length, y + LIFT,
      -s * width, 0, c * length, z,
      0, 0, 0, 1,
    );
    mesh.setMatrixAt(mesh.count++, matrix);
  };
  const finish = mesh => {
    mesh.visible = mesh.count > 0;
    if (!mesh.visible) return;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
  };
  const release = mesh => {
    mesh.removeFromParent();
    mesh.dispose();
  };
  const writeMover = (x, y, z, yaw, width, length, gradeX = 0, gradeZ = 0) =>
    write(movers, x, y, z, yaw, width, length, gradeX, gradeZ);
  return {
    register(key, group, records) {
      if (!records.length) return;
      owners.set(key, { group, records });
      treesDirty = true;
    },
    unregister(key) {
      if (!owners.delete(key)) return;
      treesDirty = true;
      if (trees) { trees.count = 0; trees.visible = false; }
    },
    sync({ npcs, player, playerRoot, bikeRoot, traffic, surfaceAt, surfaceRevision, time, weather, sunIntensity, lightBlend, directionalMatrix }) {
      material.uniforms.strength.value = contactOpacity(time, weather, sunIntensity, lightBlend);
      material.uniforms.shadowWeight.value = directionalMatrix ? .24 : 0;
      if (directionalMatrix) material.uniforms.shadowMatrix.value.copy(directionalMatrix);
      if (surfaceAt !== lastSurfaceAt || surfaceRevision !== lastSurfaceRevision) {
        npcSamples = new WeakMap();
        lastSurfaceAt = surfaceAt;
        lastSurfaceRevision = surfaceRevision;
      }
      movers.count = 0;
      const actor = (root, y, width, length) => {
        if (!root.visible) return;
        const { x, z } = root.position;
        if (![x, y, z].every(Number.isFinite)) return;
        const floor = surfaceAt(x, z, y);
        if (Number.isFinite(floor) && Math.abs(floor - y) <= .08) y = floor;
        const { gradeX, gradeZ } = contactGrade(x, y, z, surfaceAt);
        writeMover(x, y, z, root.rotation.y, width, length, gradeX, gradeZ);
      };
      const playerX = player.x ?? playerRoot.position.x;
      const playerZ = player.z ?? playerRoot.position.z;
      for (const npc of npcs) {
        const { root } = npc;
        if (!root.visible) continue;
        const { x, y, z } = root.position;
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) continue;
        const near = (x - playerX) ** 2 + (z - playerZ) ** 2 <= NPC_GRADE_DISTANCE_SQ;
        let sample = npcSamples.get(npc);
        if (!sample || sample.near !== near ||
            (x - sample.x) ** 2 + (y - sample.y) ** 2 + (z - sample.z) ** 2 >= NPC_RESAMPLE_DISTANCE_SQ) {
          const surface = surfaceAt(x, z, y);
          const floor = Number.isFinite(surface) && Math.abs(surface - y) <= .08 ? surface : y;
          const grade = near ? contactGrade(x, floor, z, surfaceAt) : { gradeX: 0, gradeZ: 0 };
          sample = { x, y, z, floor, ...grade, near };
          npcSamples.set(npc, sample);
        }
        const floor = sample.floor + (x - sample.x) * sample.gradeX + (z - sample.z) * sample.gradeZ;
        writeMover(x, floor, z, root.rotation.y, 1.62, 1.22, sample.gradeX, sample.gradeZ);
      }
      if (bikeRoot.visible) actor(bikeRoot, player.groundY, 1.52, 2.75);
      else actor(playerRoot, player.groundY, CHARACTER_BODY.crownY, 1.30);
      traffic.forEachContact(writeMover);
      finish(movers);

      let required = 0;
      for (const owner of owners.values()) {
        if (owner.visible !== owner.group.visible) treesDirty = true;
        owner.visible = owner.group.visible;
        if (owner.visible) required += owner.records.length;
      }
      if (!treesDirty) return;
      treesDirty = false;
      if (!required || !trees || required > trees.instanceMatrix.count ||
          required * 4 < trees.instanceMatrix.count) {
        if (trees) release(trees);
        trees = required ? createBatch('trees', 2 ** Math.ceil(Math.log2(required))) : null;
      }
      if (!trees) return;
      trees.count = 0;
      for (const owner of owners.values()) {
        if (!owner.visible) continue;
        for (const { x, y, z, yaw, width, gradeX, gradeZ } of owner.records) {
          write(trees, x, y, z, yaw, width, width, gradeX, gradeZ);
        }
      }
      finish(trees);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      owners.clear();
      release(movers);
      if (trees) release(trees);
      trees = null;
      geometry.dispose();
      material.dispose();
    },
  };
}
