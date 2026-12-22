import * as THREE from 'three';
import { CHARACTER_BODY } from './character.mjs';
import { createDirtyRangeTracker } from './frame-context.mjs';

const LIFT = .025;
const SAMPLE_STEP = .35;
const NPC_RESAMPLE_DISTANCE_SQ = .05 ** 2;
const NPC_GRADE_DISTANCE_SQ = 25 ** 2;
const OPACITY = { day: .64, sunset: .43, night: .29 };

function gradeAxis(x, y, z, dx, dz, surfaceAt) {
  const plus = surfaceAt(x + dx, z + dz, y);
  const minus = surfaceAt(x - dx, z - dz, y);
  const plusNear = Number.isFinite(plus) && Math.abs(plus - y) <= .22;
  const minusNear = Number.isFinite(minus) && Math.abs(minus - y) <= .22;
  if (plusNear && minusNear) return (plus - minus) / (2 * SAMPLE_STEP);
  if (plusNear) return (plus - y) / SAMPLE_STEP;
  if (minusNear) return (y - minus) / SAMPLE_STEP;
  return 0;
}

export function contactGrade(x, y, z, surfaceAt) {
  return { gradeX: gradeAxis(x, y, z, SAMPLE_STEP, 0, surfaceAt), gradeZ: gradeAxis(x, y, z, 0, SAMPLE_STEP, surfaceAt) };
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
    polygonOffsetFactor: -1.5, polygonOffsetUnits: -3, fog: true,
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
      varying float contactWeight;
      uniform mat4 shadowMatrix;
      void main() {
        ellipse = uv * 2.0 - 1.0;
        // The quad has no local Y extent, so its Y scale carries opacity.
        contactWeight = instanceMatrix[1][1];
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
      varying float contactWeight;
      uniform float strength;
      uniform float shadowWeight;
      uniform vec3 transmission;
      void main() {
        float radial = 1.0 - smoothstep(0.30, 1.0, length(ellipse));
        vec3 edge = min(shadowPosition, 1.0 - shadowPosition);
        float inside = smoothstep(0.0, 0.13, min(edge.x, min(edge.y, edge.z)));
        float alpha = radial * radial * strength * contactWeight * (1.0 - inside * shadowWeight);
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
  const moverMatrices = movers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const dirtyRange = createDirtyRangeTracker();
  const uploadRange = { start: 0, count: 0 };
  const moverValues = new Float64Array(dynamicCapacity * 9).fill(NaN);
  moverMatrices.onUpload(() => {
    dirtyRange.reset();
    moverMatrices.clearUpdateRanges();
  });
  let trees = null, treesDirty = false, disposed = false;
  const owners = new Map();
  let npcSamples = new WeakMap();
  let lastSurfaceAt, lastSurfaceRevision;
  const matrix = new THREE.Matrix4();
  const write = (mesh, x, y, z, yaw, width, length, gradeX, gradeZ, weight = 1) => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(yaw) ||
        !Number.isFinite(width) || !Number.isFinite(length) || !Number.isFinite(gradeX) || !Number.isFinite(gradeZ)) return;
    const slot = mesh.count;
    if (slot >= mesh.instanceMatrix.count) return;
    mesh.count++;
    if (mesh === movers) {
      const i = slot * 9;
      if (moverValues[i] === x && moverValues[i + 1] === y && moverValues[i + 2] === z &&
          moverValues[i + 3] === yaw && moverValues[i + 4] === width && moverValues[i + 5] === length &&
          moverValues[i + 6] === gradeX && moverValues[i + 7] === gradeZ && moverValues[i + 8] === weight) return;
      moverValues[i] = x;
      moverValues[i + 1] = y;
      moverValues[i + 2] = z;
      moverValues[i + 3] = yaw;
      moverValues[i + 4] = width;
      moverValues[i + 5] = length;
      moverValues[i + 6] = gradeX;
      moverValues[i + 7] = gradeZ;
      moverValues[i + 8] = weight;
      dirtyRange.mark(slot);
      moversChanged = true;
    }
    const c = Math.cos(yaw), s = Math.sin(yaw);
    // Shear the plane onto the support grade while keeping the footprint in XZ.
    matrix.set(
      c * width, 0, s * length, x,
      (c * gradeX - s * gradeZ) * width, weight, (s * gradeX + c * gradeZ) * length, y + LIFT,
      -s * width, 0, c * length, z,
      0, 0, 0, 1,
    );
    mesh.setMatrixAt(slot, matrix);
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
  let moversChanged = false;
  function writeFootprint(root, x, y, z, width, length, gradeX, gradeZ, airborne = 0) {
    const gait = root.userData.walkContact;
    const yaw = root.rotation.y;
    if(!gait){writeMover(x,y,z,yaw,width,length,gradeX,gradeZ);return;}
    const dx = Math.sin(yaw)*gait.center, dz = Math.cos(yaw)*gait.center;
    const slope = Math.min(.22,Math.hypot(gradeX,gradeZ));
    const weight = THREE.MathUtils.clamp(1-airborne*1.65,.18,1);
    write(movers,x+dx,y+dx*gradeX+dz*gradeZ,z+dz,yaw,.88+slope*.17,
      .77+gait.spread*.71+slope*.2,gradeX,gradeZ,weight);
  }
  function writeActor(root, y, width, length, surfaceAt) {
    if (!root.visible) return;
    const { x, z } = root.position;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    const floor = surfaceAt(x, z, y);
    if (Number.isFinite(floor) && Math.abs(floor - y) <= .08) y = floor;
    writeFootprint(root,x,y,z,width,length,
      gradeAxis(x,y,z,SAMPLE_STEP,0,surfaceAt),gradeAxis(x,y,z,0,SAMPLE_STEP,surfaceAt),
      root.userData.pose==='jump'?Math.max(0,root.position.y-y):0);
  }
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
      const previousCount = movers.count;
      movers.count = 0;
      moversChanged = false;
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
          if (!sample) npcSamples.set(npc, sample = {});
          sample.x = x;
          sample.y = y;
          sample.z = z;
          sample.floor = floor;
          sample.near = near;
          sample.gradeX = near ? gradeAxis(x, floor, z, SAMPLE_STEP, 0, surfaceAt) : 0;
          sample.gradeZ = near ? gradeAxis(x, floor, z, 0, SAMPLE_STEP, surfaceAt) : 0;
        }
        const floor = sample.floor + (x - sample.x) * sample.gradeX + (z - sample.z) * sample.gradeZ;
        writeFootprint(root,x,floor,z,1.62,1.22,sample.gradeX,sample.gradeZ);
      }
      if (bikeRoot.visible) writeActor(bikeRoot, player.groundY, 1.52, 2.75, surfaceAt);
      else writeActor(playerRoot, player.groundY, CHARACTER_BODY.crownY, 1.30, surfaceAt);
      traffic.forEachContact(writeMover);
      movers.visible = movers.count > 0;
      if (moversChanged) {
        // A culled mesh can carry pending writes across multiple syncs.
        uploadRange.start = dirtyRange.minDirty * 16;
        uploadRange.count = (dirtyRange.maxDirty - dirtyRange.minDirty + 1) * 16;
        if (!moverMatrices.updateRanges.length) moverMatrices.updateRanges.push(uploadRange);
        moverMatrices.needsUpdate = true;
      }
      if (movers.visible && (moversChanged || movers.count !== previousCount)) movers.computeBoundingSphere();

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
