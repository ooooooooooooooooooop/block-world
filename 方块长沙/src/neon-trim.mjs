import * as THREE from 'three';
import {COMMERCIAL_LIGHT_COLORS} from './building-facade-look.mjs';
import {FACADE_RELIEF_RADIUS} from './facade-relief.mjs';
import {sampleRooftopLightProgram} from './window-life-vignettes.mjs';

const SECTION = .12;
const STYLES = {
  commercial: [COMMERCIAL_LIGHT_COLORS.cyan, COMMERCIAL_LIGHT_COLORS.magenta, COMMERCIAL_LIGHT_COLORS.violet],
  office: [COMMERCIAL_LIGHT_COLORS.cyan, COMMERCIAL_LIGHT_COLORS.amber],
};

export function createNeonTrim(reliefRoot, {originX = 0, originZ = 0} = {}) {
  if (!reliefRoot || !reliefRoot.userData) return null;
  const buildings = (reliefRoot.userData.facadeReliefEdges ?? []).flatMap(({buildingId, family, edges}) => {
    const palette = Object.hasOwn(STYLES, family) && STYLES[family];
    if (!palette || !edges?.crown?.length) return [];
    const id = String(buildingId);
    let seed = 0;
    for (let i = 0; i < id.length; i++) seed = (seed * 31 + id.charCodeAt(i)) >>> 0;
    const bounds = new THREE.Box2();
    const segments = [];
    function add(start, end, lift, gain, isCrown = false) {
      if (Math.hypot(end[0]-start[0], end[1]-start[1], end[2]-start[2]) < SECTION) return;
      segments.push({start, end, lift, gain, isCrown});
      for (const [x,,z] of [start, end]) bounds.expandByPoint(new THREE.Vector2(x,z));
    }
    for (const {start,end} of edges.crown) add(start,end,.08,family === 'commercial' ? 10 : 8, true);
    // Reserve the street-facing floors for existing fascia and authored signs.
    const top = edges.crown[0].start[1];
    let firstBand = Infinity, upperBand = -Infinity;
    for (const {start} of edges.bands) {
      firstBand = Math.min(firstBand,start[1]);
      if (start[1] <= top-6) upperBand = Math.max(upperBand,start[1]);
    }
    const interpolate = (a,b,t) => a.map((value,i) => THREE.MathUtils.lerp(value,b[i],t));
    for (const {start,end} of edges.bands) {
      if (start[1] !== upperBand || upperBand < Math.max(top-14,firstBand+7)) continue;
      const length = Math.hypot(end[0]-start[0],end[2]-start[2]);
      if (length < 3) continue;
      const fraction = Math.min(.22, 2.4/length);
      add(start,interpolate(start,end,fraction),.16,6);
      add(interpolate(end,start,fraction),end,.16,6);
    }
    for (const corner of edges.corners) add(corner,[corner[0],corner[1]+.32,corner[2]],.05,7);
    if (!segments.length) return [];
    const rooftopProgram = sampleRooftopLightProgram(id, {
      family,
      heightMeters: top,
      hour: 21.0,
    });
    const baseColor = new THREE.Color(palette[seed % palette.length]);
    if (rooftopProgram.eligible) {
      baseColor.lerp(new THREE.Color().setRGB(...rooftopProgram.primaryColorLinear), 0.35);
    }
    return [{bounds, segments, color: baseColor, rooftopProgram}];
  });
  if (!buildings.length) return null;

  const geometry = new THREE.BoxGeometry(1,1,1);
  geometry.clearGroups();
  const material = new THREE.MeshBasicMaterial({transparent:true, depthWrite:false});
  const mesh = new THREE.InstancedMesh(geometry,material,buildings.reduce((sum,entry) => sum+entry.segments.length,0));
  mesh.name = 'city-neon-trim';
  mesh.userData = {decorative:true, decorativeVisual:true, estimated:true};
  mesh.raycast = () => {};
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.setColorAt(0,new THREE.Color());
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0;
  mesh.visible = false;
  reliefRoot.add(mesh);

  const camera = new THREE.Vector2(), start = new THREE.Vector3(), end = new THREE.Vector3();
  const direction = new THREE.Vector3(), position = new THREE.Vector3(), scale = new THREE.Vector3();
  const axis = new THREE.Vector3(1,0,0), rotation = new THREE.Quaternion(), matrix = new THREE.Matrix4();
  const color = new THREE.Color();
  const rooftopColor = new THREE.Color();
  let previous = [];
  function sync(x, z, quality, glow, options = null) {
    const radius = FACADE_RELIEF_RADIUS[quality] ?? 0;
    mesh.visible = glow > 0 && radius > 0;
    if (!mesh.visible) return;
    material.opacity = THREE.MathUtils.smoothstep(glow,0,.35);
    material.color.setScalar(glow);
    camera.set(x,z);
    const hourOpt = options && typeof options === 'object' && Number.isFinite(options.hour) ? options.hour : null;
    const selected = buildings.filter(({bounds}) => bounds.distanceToPoint(camera) <= radius);
    if (hourOpt !== null || selected.length !== previous.length || selected.some((building,i) => building !== previous[i])) {
      previous = selected;
      mesh.count = 0;
      for (const building of selected) {
        const show = hourOpt !== null && building.rooftopProgram.eligible
          ? sampleRooftopLightProgram(building.rooftopProgram.pattern, {
              family: 'commercial',
              heightMeters: 60,
              hour: hourOpt,
              enabled: true,
            })
          : building.rooftopProgram;
        for (const segment of building.segments) {
          start.fromArray(segment.start);
          end.fromArray(segment.end);
          direction.subVectors(end,start);
          scale.set(direction.length(),SECTION,SECTION);
          rotation.setFromUnitVectors(axis,direction.normalize());
          position.addVectors(start,end).multiplyScalar(.5);
          position.x -= originX;
          position.y += segment.lift;
          position.z -= originZ;
          mesh.setMatrixAt(mesh.count,matrix.compose(position,rotation,scale));
          color.copy(building.color);
          if (segment.isCrown && show.active) {
            rooftopColor.setRGB(...show.primaryColorLinear);
            color.lerp(rooftopColor, 0.45);
          }
          mesh.setColorAt(mesh.count++,color.multiplyScalar(segment.gain));
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
      if (mesh.count) mesh.computeBoundingSphere();
    }
    mesh.visible = mesh.count > 0;
  }
  // The chunk resource visitor owns the batch, its geometry and material.
  return {mesh,sync};
}
