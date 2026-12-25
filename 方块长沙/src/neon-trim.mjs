import * as THREE from 'three';
import {COMMERCIAL_LIGHT_COLORS} from './building-facade-look.mjs';
import {FACADE_RELIEF_RADIUS} from './facade-relief.mjs';
import {sampleRooftopLightProgram} from './window-life-vignettes.mjs';

const SECTION = .12;

export const CHANGSHA_NEON_PALETTE = Object.freeze({
  warmAmberGold: COMMERCIAL_LIGHT_COLORS.amber,
  xiangjiangCyan: COMMERCIAL_LIGHT_COLORS.cyan,
  ifsViolet: COMMERCIAL_LIGHT_COLORS.violet,
  ifsMagenta: COMMERCIAL_LIGHT_COLORS.magenta,
});

// Layered Wuyi commercial & Xiangjiang riverside skyline color themes:
// primary (crown), accent (upper band / flow target), corner (vertical edge pins).
export const NEON_THEMES = Object.freeze({
  commercial: Object.freeze([
    Object.freeze({ primary: CHANGSHA_NEON_PALETTE.warmAmberGold, accent: CHANGSHA_NEON_PALETTE.xiangjiangCyan, corner: CHANGSHA_NEON_PALETTE.ifsMagenta }),
    Object.freeze({ primary: CHANGSHA_NEON_PALETTE.warmAmberGold, accent: CHANGSHA_NEON_PALETTE.ifsMagenta, corner: CHANGSHA_NEON_PALETTE.xiangjiangCyan }),
    Object.freeze({ primary: CHANGSHA_NEON_PALETTE.xiangjiangCyan, accent: CHANGSHA_NEON_PALETTE.warmAmberGold, corner: CHANGSHA_NEON_PALETTE.ifsViolet }),
    Object.freeze({ primary: CHANGSHA_NEON_PALETTE.warmAmberGold, accent: CHANGSHA_NEON_PALETTE.xiangjiangCyan, corner: CHANGSHA_NEON_PALETTE.ifsMagenta }),
  ]),
  office: Object.freeze([
    Object.freeze({ primary: CHANGSHA_NEON_PALETTE.warmAmberGold, accent: CHANGSHA_NEON_PALETTE.xiangjiangCyan, corner: CHANGSHA_NEON_PALETTE.warmAmberGold }),
    Object.freeze({ primary: CHANGSHA_NEON_PALETTE.xiangjiangCyan, accent: CHANGSHA_NEON_PALETTE.warmAmberGold, corner: CHANGSHA_NEON_PALETTE.xiangjiangCyan }),
    Object.freeze({ primary: CHANGSHA_NEON_PALETTE.warmAmberGold, accent: CHANGSHA_NEON_PALETTE.xiangjiangCyan, corner: CHANGSHA_NEON_PALETTE.ifsViolet }),
  ]),
});

const WARM_AMBER_LINEAR = new THREE.Color(CHANGSHA_NEON_PALETTE.warmAmberGold);

export function evaluateNeonRhythm({
  timeSeconds = 0,
  hour = 21,
  phase = 0,
  segmentIndex = 0,
  isCrown = false,
  reducedMotion = false,
} = {}) {
  const safeHour = Number.isFinite(hour) ? ((hour % 24) + 24) % 24 : 21;
  const distFromBlueHour = Math.abs(safeHour - 19.0);
  const blueHourWarmth = Math.max(0, 1 - distFromBlueHour / 1.1);

  if (reducedMotion || !Number.isFinite(timeSeconds)) {
    return {
      pulse: 1,
      flowMix: 0,
      blueHourWarmth: +blueHourWarmth.toFixed(4),
    };
  }

  const safePhase = Number.isFinite(phase) ? phase : 0;
  const safeIdx = Number.isFinite(segmentIndex) ? segmentIndex : 0;

  // Calm skyline breathing (~10s cycle) + subtle traveling ripple across segments.
  const breathWave = Math.sin(timeSeconds * 0.62 + safePhase + safeIdx * 0.45);
  const shimmerWave = Math.sin(timeSeconds * 0.29 + safePhase * 1.37 - safeIdx * 0.25);
  const amplitude = isCrown ? 0.11 : 0.08;
  const pulse = THREE.MathUtils.clamp(1 + amplitude * (0.7 * breathWave + 0.3 * shimmerWave), 0.86, 1.14);

  const flowWave = 0.5 + 0.5 * Math.sin(timeSeconds * 0.42 + safePhase * 0.85 + safeIdx * 0.65);
  const flowMix = THREE.MathUtils.clamp((isCrown ? 0.28 : 0.22) * flowWave, 0, 0.35);

  return {
    pulse: +pulse.toFixed(4),
    flowMix: +flowMix.toFixed(4),
    blueHourWarmth: +blueHourWarmth.toFixed(4),
  };
}

function scaleColorToPeak(target, desiredPeak) {
  const peak = Math.max(target.r, target.g, target.b);
  if (peak > 1e-4) target.multiplyScalar(desiredPeak / peak);
  return target;
}

export function createNeonTrim(reliefRoot, {originX = 0, originZ = 0} = {}) {
  if (!reliefRoot || !reliefRoot.userData) return null;
  const buildings = (reliefRoot.userData.facadeReliefEdges ?? []).flatMap(({buildingId, family, edges}) => {
    const themes = Object.hasOwn(NEON_THEMES, family) && NEON_THEMES[family];
    if (!themes || !edges?.crown?.length) return [];
    const id = String(buildingId);
    let seed = 0;
    for (let i = 0; i < id.length; i++) seed = (seed * 31 + id.charCodeAt(i)) >>> 0;
    const bounds = new THREE.Box2();
    const segments = [];
    function add(start, end, lift, gain, role = 'band') {
      if (Math.hypot(end[0]-start[0], end[1]-start[1], end[2]-start[2]) < SECTION) return;
      segments.push({start, end, lift, gain, role, isCrown: role === 'crown'});
      for (const [x,,z] of [start, end]) bounds.expandByPoint(new THREE.Vector2(x,z));
    }
    for (const {start,end} of edges.crown) add(start,end,.08,family === 'commercial' ? 7.0 : 5.8, 'crown');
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
      add(start,interpolate(start,end,fraction),.16,4.5,'band');
      add(interpolate(end,start,fraction),end,.16,4.5,'band');
    }
    for (const corner of edges.corners) add(corner,[corner[0],corner[1]+.32,corner[2]],.05,5.0,'corner');
    if (!segments.length) return [];
    const rooftopProgram = sampleRooftopLightProgram(id, {
      family,
      heightMeters: top,
      hour: 21.0,
    });
    const theme = themes[seed % themes.length];
    const baseColor = new THREE.Color(theme.primary);
    const accentColor = new THREE.Color(theme.accent);
    const cornerColor = new THREE.Color(theme.corner);
    if (rooftopProgram.eligible) {
      baseColor.lerp(new THREE.Color().setRGB(...rooftopProgram.primaryColorLinear), 0.3);
    }
    const phase = (seed % 1024) * 0.0061359;
    return [{bounds, segments, color: baseColor, accentColor, cornerColor, phase, rooftopProgram}];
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
  let lastHour = 21;

  function applySegmentColor(index, building, segment, segIdx, show, rhythm) {
    if (segment.role === 'crown') {
      color.copy(building.color);
      if (rhythm.flowMix > 0) color.lerp(building.accentColor, rhythm.flowMix);
      if (show.active) {
        rooftopColor.setRGB(...show.primaryColorLinear);
        color.lerp(rooftopColor, 0.4);
      }
    } else if (segment.role === 'corner') {
      color.copy(building.cornerColor);
      if (rhythm.flowMix > 0) color.lerp(building.color, rhythm.flowMix * 0.7);
    } else {
      color.copy(building.accentColor);
      if (rhythm.flowMix > 0) color.lerp(building.color, rhythm.flowMix);
    }
    if (rhythm.blueHourWarmth > 0) {
      color.lerp(WARM_AMBER_LINEAR, rhythm.blueHourWarmth * 0.14);
    }
    const desiredPeak = THREE.MathUtils.clamp(segment.gain * rhythm.pulse, 3.5, 7.5);
    scaleColorToPeak(color, desiredPeak);
    mesh.setColorAt(index, color);
  }

  function updateRhythm(timeSeconds = 0, {hour = lastHour, reducedMotion = false} = {}) {
    if (!previous.length || !mesh.count) return;
    const effectiveHour = Number.isFinite(hour) ? hour : lastHour;
    lastHour = effectiveHour;
    let index = 0;
    for (const building of previous) {
      const show = building.rooftopProgram.eligible
        ? sampleRooftopLightProgram(building.rooftopProgram.pattern, {
            family: 'commercial',
            heightMeters: 60,
            hour: effectiveHour,
            enabled: true,
          })
        : building.rooftopProgram;
      for (let segIdx = 0; segIdx < building.segments.length; segIdx++) {
        const segment = building.segments[segIdx];
        const rhythm = evaluateNeonRhythm({
          timeSeconds,
          hour: effectiveHour,
          phase: building.phase,
          segmentIndex: segIdx,
          isCrown: segment.isCrown,
          reducedMotion,
        });
        applySegmentColor(index++, building, segment, segIdx, show, rhythm);
      }
    }
    mesh.instanceColor.needsUpdate = true;
  }

  function sync(x, z, quality, glow, options = null) {
    const radius = FACADE_RELIEF_RADIUS[quality] ?? 0;
    mesh.visible = glow > 0 && radius > 0;
    if (!mesh.visible) return;
    material.opacity = THREE.MathUtils.smoothstep(glow,0,.35);
    material.color.setScalar(glow);
    camera.set(x,z);
    const hasOptions = options && typeof options === 'object';
    const hourOpt = hasOptions && Number.isFinite(options.hour) ? options.hour : null;
    const timeOpt = hasOptions && Number.isFinite(options.timeSeconds) ? options.timeSeconds : null;
    const reducedMotion = Boolean(hasOptions && options.reducedMotion);
    if (hourOpt !== null) lastHour = hourOpt;
    const selected = buildings.filter(({bounds}) => bounds.distanceToPoint(camera) <= radius);
    const selectionChanged = selected.length !== previous.length || selected.some((building,i) => building !== previous[i]);
    if (hourOpt !== null || timeOpt !== null || selectionChanged) {
      previous = selected;
      mesh.count = 0;
      const effectiveHour = hourOpt !== null ? hourOpt : lastHour;
      for (const building of selected) {
        const show = hourOpt !== null && building.rooftopProgram.eligible
          ? sampleRooftopLightProgram(building.rooftopProgram.pattern, {
              family: 'commercial',
              heightMeters: 60,
              hour: effectiveHour,
              enabled: true,
            })
          : building.rooftopProgram;
        for (let segIdx = 0; segIdx < building.segments.length; segIdx++) {
          const segment = building.segments[segIdx];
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
          const rhythm = evaluateNeonRhythm({
            timeSeconds: timeOpt !== null ? timeOpt : NaN,
            hour: effectiveHour,
            phase: building.phase,
            segmentIndex: segIdx,
            isCrown: segment.isCrown,
            reducedMotion,
          });
          applySegmentColor(mesh.count++, building, segment, segIdx, show, rhythm);
        }
      }
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
      if (mesh.count) mesh.computeBoundingSphere();
    }
    mesh.visible = mesh.count > 0;
  }
  // The chunk resource visitor owns the batch, its geometry and material.
  return {mesh, sync, updateRhythm};
}
