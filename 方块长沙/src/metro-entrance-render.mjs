import * as THREE from 'three';
import {entranceTreads,entranceProfileOffset,entrancePoint} from './metro-entrance-profile.mjs';
import {walkSurface} from './walk-spaces.mjs';
import {boundarySegment} from './space-boundaries.mjs';
import {ACTOR_BODY} from './actor-motion.mjs';
import {bodyBoundaryClearance} from './space-clearances.mjs';
import {registerWalkConnection} from './walk-connections.mjs';

const METRO_WEATHER_ATTENUATION = Object.freeze({
  clear: 1.0,
  sunny: 1.0,
  cloudy: 0.92,
  overcast: 0.9,
  mist: 0.8,
  haze: 0.8,
  fog: 0.74,
  rain: 0.78,
  drizzle: 0.82,
  shower: 0.78,
  storm: 0.66,
  thunderstorm: 0.66,
  'heavy-rain': 0.68
});

const METRO_GLOW_ZERO = Object.freeze({
  totemGlow: 0,
  canopyGlow: 0,
  trimGlow: 0,
  warmBias: 0
});

function clamp01(value) {
  if (!Number.isFinite(value)) return 0;
  return value <= 0 ? 0 : value >= 1 ? 1 : value;
}

function smoothstep(edge0, edge1, x) {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function round4(value) {
  return Math.round(clamp01(value) * 10000) / 10000;
}

function resolveWeatherAttenuation(weather) {
  if (typeof weather !== 'string') return 1.0;
  const key = weather.trim().toLowerCase();
  if (!key) return 1.0;
  return METRO_WEATHER_ATTENUATION[key] ?? 1.0;
}

/**
 * Pure evaluator for Changsha Metro entrance blue-hour & night lightbox/canopy glow.
 * - Daytime (8.0h–17.0h inclusive, including 12.0h noon): strictly extinguished (0).
 * - Blue hour (peaking at 19.05h) and evening/night (20.0h–23.5h): softly lights
 *   red-blue metro totem lightboxes and warm-white canopy soffit/lining.
 * - Rain/storm/fog/mist weather: softly attenuated to avoid bloom overexposure.
 * - Invalid inputs (NaN/Infinity/null/undefined): safely zeroed.
 */
export function evaluateMetroEntranceNightGlow(hour, weather = 'clear') {
  if (typeof hour !== 'number' || !Number.isFinite(hour)) {
    return METRO_GLOW_ZERO;
  }
  const h = ((hour % 24) + 24) % 24;
  if (h >= 8.0 && h <= 17.0) {
    return METRO_GLOW_ZERO;
  }

  let nightEnvelope = 0;
  if (h > 17.0 && h < 18.85) {
    nightEnvelope = smoothstep(17.0, 18.85, h);
  } else if (h >= 18.85 && h <= 23.5) {
    nightEnvelope = 1.0;
  } else if (h > 23.5) {
    nightEnvelope = 1.0 - 0.28 * smoothstep(23.5, 24.5, h);
  } else if (h < 0.5) {
    nightEnvelope = 1.0 - 0.28 * smoothstep(23.5, 24.5, h + 24.0);
  } else if (h < 5.0) {
    nightEnvelope = 0.72;
  } else {
    nightEnvelope = 0.72 * (1.0 - smoothstep(5.0, 8.0, h));
  }

  if (!(nightEnvelope > 0)) {
    return METRO_GLOW_ZERO;
  }

  const blueDelta = (h - 19.05) / 0.52;
  const blueHourBoost = h >= 17.5 && h <= 21.0
    ? Math.exp(-(blueDelta * blueDelta))
    : 0;

  const weatherAtten = resolveWeatherAttenuation(weather);
  const totemGlow = round4((0.84 * nightEnvelope + 0.16 * blueHourBoost * nightEnvelope) * weatherAtten);
  const canopyGlow = round4((0.76 * nightEnvelope + 0.14 * blueHourBoost * nightEnvelope) * weatherAtten);
  const trimGlow = round4((0.46 * nightEnvelope + 0.12 * blueHourBoost * nightEnvelope) * weatherAtten);
  const warmWeatherShift = 0.88 + 0.12 * weatherAtten;
  const warmBias = round4((0.68 * nightEnvelope + 0.22 * (1 - 0.35 * blueHourBoost) * nightEnvelope) * warmWeatherShift);

  return Object.freeze({
    totemGlow,
    canopyGlow,
    trimGlow,
    warmBias
  });
}

export function applyMetroEntranceNightGlow(materials = null, hour = 12, weather = 'clear', signMaterials = null) {
  const glow = evaluateMetroEntranceNightGlow(hour, weather);
  const signIntensity = round4(0.68 * glow.totemGlow);
  for (const mat of signMaterials ?? []) {
    mat.emissiveIntensity = signIntensity;
  }
  if (!materials || typeof materials !== 'object') return glow;

  const r = 0.92 + (1.0 - 0.92) * glow.warmBias;
  const g = 0.94 + (0.89 - 0.94) * glow.warmBias;
  const b = 0.98 + (0.72 - 0.98) * glow.warmBias;

  if (materials.glow && typeof materials.glow === 'object') {
    if (materials.glow.emissive && typeof materials.glow.emissive.setRGB === 'function') {
      materials.glow.emissive.setRGB(r, g, b);
    }
    if ('emissiveIntensity' in materials.glow) {
      materials.glow.emissiveIntensity = Number((glow.canopyGlow * 1.45 + glow.totemGlow * 0.45).toFixed(4));
    }
  }
  if (materials.totem && materials.totem !== materials.glow && typeof materials.totem === 'object') {
    if (materials.totem.emissive && typeof materials.totem.emissive.setRGB === 'function') {
      materials.totem.emissive.setRGB(r, g, b);
    }
    if ('emissiveIntensity' in materials.totem) {
      materials.totem.emissiveIntensity = Number((glow.totemGlow * 1.6).toFixed(4));
    }
  }
  if (
    materials.trim &&
    materials.trim !== materials.glow &&
    materials.trim !== materials.pavement &&
    typeof materials.trim === 'object'
  ) {
    if ('emissiveIntensity' in materials.trim) {
      materials.trim.emissiveIntensity = Number((glow.trimGlow * 0.35).toFixed(4));
    }
  }

  return glow;
}


function worldPoint(exit,lateral,along){return entrancePoint(exit,along,lateral);}

function tilePoint(entry, exit, lateral, along) {
  const point = worldPoint(exit, lateral, along);
  return { x: point.x - entry.originX, z: point.z - entry.originZ };
}

function isEligible(entry, exit, size) {
  return Number.isFinite(entry.originX) && Number.isFinite(entry.originZ) &&
    exit.x >= entry.originX && exit.x < entry.originX + size &&
    exit.z >= entry.originZ && exit.z < entry.originZ + size;
}

function localOffset(exit,lateral,along){return entranceProfileOffset(exit.profile,along);}

function addBoundary(entry,exit,lateral,start,end,width,minY,maxY,endMinY=minY,endMaxY=maxY,kind='metro-boundary'){
  entry.furniture.push(boundarySegment({...worldPoint(exit,lateral,start),minY,maxY},{...worldPoint(exit,lateral,end),minY:endMinY,maxY:endMaxY},width,{id:`metro:${exit.id}:${kind}:${lateral}:${start}`,kind,entranceId:exit.id,source:exit.source}));
}
function addCollision(entry,exit,lateral,along,width,depth,minY,maxY){
  addBoundary(entry,exit,lateral,along-depth/2,along+depth/2,width,minY,maxY);
}

function addBox(group, entry, exit, heading, material,
  lateral, bottom, along, width, height, depth) {
  const point = tilePoint(entry, exit, lateral, along);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.position.set(point.x, bottom + height / 2, point.z);
  mesh.rotation.y = heading;
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function addSlopedBox(group, entry, exit, heading, material,
  lateral, centerY, along, width, height, depth, slope) {
  const point = tilePoint(entry, exit, lateral, along);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), material);
  mesh.position.set(point.x, centerY, point.z);
  const yaw = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(0, 1, 0), heading);
  const incline = new THREE.Quaternion().setFromAxisAngle(
    new THREE.Vector3(1, 0, 0), slope);
  mesh.quaternion.copy(yaw).multiply(incline);
  mesh.castShadow = mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function roundedRoof(width, length, radius, depth) {
  const shape = new THREE.Shape();
  const halfWidth = width / 2;
  const halfLength = length / 2;
  const r = Math.min(radius, halfWidth, halfLength);
  shape.moveTo(-halfWidth + r, -halfLength);
  shape.lineTo(halfWidth - r, -halfLength);
  shape.quadraticCurveTo(halfWidth, -halfLength, halfWidth, -halfLength + r);
  shape.lineTo(halfWidth, halfLength - r);
  shape.quadraticCurveTo(halfWidth, halfLength, halfWidth - r, halfLength);
  shape.lineTo(-halfWidth + r, halfLength);
  shape.quadraticCurveTo(-halfWidth, halfLength, -halfWidth, halfLength - r);
  shape.lineTo(-halfWidth, -halfLength + r);
  shape.quadraticCurveTo(-halfWidth, -halfLength, -halfWidth + r, -halfLength);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelSegments: 2,
    bevelSize: 0.06,
    bevelThickness: 0.035,
    curveSegments: 8,
    steps: 1
  });
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

function addOneExit(group, entry, sample, m, sign, exit, signMaterials) {
  const profile = exit.profile;
  const heading = Math.atan2(exit.dx, exit.dz);
  const widthScale=profile.width/6.4;
  const baseYValue = sample(entry, exit.x, exit.z);
  if(!Number.isFinite(baseYValue))throw new Error(`Entrance ${exit.id} has no terrain datum`);
  const baseY=baseYValue+.1;
  const plinthTop = baseY + (profile.topRise ?? 0.48);
  const roofBottom = plinthTop + 4.05;
  const roofWidth = profile.width + 0.8;
  const roofLength = profile.approach + profile.length + 0.8;
  const roofCenter = (profile.length - profile.approach) / 2;
  const roofDepth = 0.22;
  const roof = new THREE.Mesh(
    roundedRoof(roofWidth, roofLength, 1.1, roofDepth), m.dark);
  const roofPoint = tilePoint(entry, exit, 0, roofCenter);
  roof.position.set(roofPoint.x, roofBottom, roofPoint.z);
  roof.rotation.y = heading;
  roof.castShadow = roof.receiveShadow = true;
  group.add(roof);

  // The 2025 canopy has a pale soffit beneath the dark rounded metal edge.
  const soffit = addBox(group,entry,exit,heading,m.cream,0,roofBottom-.08,roofCenter,roofWidth-.22,.04,roofLength-.3);
  soffit.userData.metroGlowRole = 'canopy-soffit';
  // Warm edge strip, paired ceiling lights, and the black station header.
  const roofTop = roofBottom + roofDepth + 0.035;
  const halfW = roofWidth / 2;
  const halfL = roofLength / 2;
  for (const lateral of [-halfW + 0.08, halfW - 0.08]) {
    const strip = addBox(group, entry, exit, heading, m.glow, lateral, roofTop,
      roofCenter, 0.07, 0.055, roofLength - 1.4);
    strip.userData.metroGlowRole = 'canopy-strip';
  }
  for (const along of [roofCenter - halfL + 0.08, roofCenter + halfL - 0.08]) {
    const strip = addBox(group, entry, exit, heading, m.glow, 0, roofTop,
      along, roofWidth - 1.4, 0.055, 0.07);
    strip.userData.metroGlowRole = 'canopy-strip';
  }
  for (const lateral of [-2.05, 2.05]) {
    const lamp = addBox(group, entry, exit, heading, m.glow, lateral,
      roofBottom - 0.10, 1.0, 1.25, 0.025, 0.42);
    lamp.userData.metroGlowRole = 'canopy-light';
  }

  const headerAlong = -1.95;
  const headerBottom = plinthTop + 3.05;
  const header = addBox(group, entry, exit, heading, m.dark, 0, headerBottom,
    headerAlong, profile.width - 0.7, 0.82, 0.2);
  header.userData.metroGlowRole = 'totem-header';
  // Keep the illuminated reveal below the lettering and behind its face.
  const reveal = addBox(group, entry, exit, heading, m.totem ?? m.glow,
    0, headerBottom + .045, headerAlong - .104, profile.width - .94, .025, .012);
  reveal.userData.metroGlowRole = 'totem-reveal';
  // Recessed runs start behind the sign and the existing pair of downlights.
  const first = 1.55, gap = .36, run = (profile.length - .65 - first - 2 * gap) / 3;
  if (run > 0) {
    for (const lateral of [-profile.width * .32, profile.width * .32]) {
      for (let i = 0; i < 3; i++) {
        const strip = addBox(group, entry, exit, heading, m.glow, lateral,
          roofBottom - .105, first + run / 2 + i * (run + gap), .075, .025, run);
        strip.userData.metroGlowRole = 'soffit-segment';
      }
    }
  }
  if (typeof sign === 'function') {
    const faceYaw = Math.atan2(-exit.dx, -exit.dz);
    const signY = headerBottom + 0.42;
    const items=[...(exit.lines??[]).map(line=>({text:line.name,bg:line.color,width:.8})),...(exit.stationName?[{text:exit.stationName,bg:'#101216',width:2.5}]:[]),{text:exit.id+' 出入口',bg:'#101216',width:1.1}];
    const total=items.reduce((s,l)=>s+l.width,0)+.15*(items.length-1),scale=Math.min(1,5.7/total);
    let cursor=-total*scale/2;
    const labels=items.map(l=>{const width=l.width*scale,out={...l,width,lateral:cursor+width/2};cursor+=width+.15*scale;return out;});
    for (const label of labels) {
      const point = tilePoint(entry, exit, label.lateral*widthScale, headerAlong - 0.115);
      const board = sign(
        group, label.text, point.x, signY, point.z,
        label.width * widthScale, 0.48, faceYaw,
        label.bg, '#f5f6f4', true
      );
      board?.traverse?.(node => {
        const source = node.material;
        if (!source?.map || !source.emissive) return;
        const mat = source.clone();
        mat.emissive.setHex(0xffffff);
        mat.emissiveMap = source.map;
        mat.emissiveIntensity = 0;
        delete mat.userData.immutablePooled;
        mat.userData.worldShared = false;
        if (source.map?.userData) source.map.userData.worldShared = true;
        node.material = mat;
        signMaterials.add(mat);
      });
    }
  }

  // Ground is clipped under the entire entrance. Bridge the datum lift and
  // bury the skirt below the paving, stopping before the first descending step.
  const skirtBottom = baseYValue - .25;
  const skirt = addBox(group, entry, exit, heading, m.pavement, 0, skirtBottom,
    (profile.landingLength - profile.approach) / 2, profile.width,
    baseY - skirtBottom, profile.approach + profile.landingLength);
  skirt.userData.entranceSkirt = exit.id;

  // The visible solids and the walking sampler consume exactly the same treads.
  for(const tread of entranceTreads(profile)) {
    const run=tread.end-tread.start;
    // Full-width boxes close both sides down to the plinth datum. Keep the
    // underground flight on its own footing, including the final tread.
    const thickness=tread.kind==='descent'?Math.max(.08,tread.top+profile.depth):tread.top;
    const bottom=tread.kind==='descent'?baseY+tread.top-thickness:baseY;
    const mesh=addBox(group,entry,exit,heading,m.pavement,0,bottom,(tread.start+tread.end)/2,profile.width,thickness,run);
    mesh.userData.entranceTread={id:exit.id,...tread};
    walkSurface(mesh,{id:`metro:${exit.stationName??''}:${exit.id}`,kind:'stairs',priority:0,solid:true,placeName:exit.stationName,level:exit.id+'出入口',source:exit.source});
    if(tread.kind!=='landing')addBox(group,entry,exit,heading,m.trim,0,baseY+tread.top,tread.kind==='approach'?tread.end-.025:tread.start+.025,profile.width,.018,.05);
  }
  const tactile = m.tactile ?? (m.tactile = new THREE.MeshLambertMaterial({
    color: '#e4c14f'
  }));
  for (const along of [0.18, profile.landingLength - 0.22]) {
    addBox(group, entry, exit, heading, tactile, 0,
      baseY + profile.topRise + 0.008, along,
      profile.width - 0.35, 0.025, 0.16);
  }

  const stairRun=profile.length-profile.landingLength,totalDrop=profile.topRise+profile.depth;

  // Two escalators beside a visible stair lane; a solid end wall closes
  // the modeled run. The full station beyond it is not reconstructed.
  const stairSlope = Math.atan2(totalDrop, stairRun);
  const meanFloor = baseY + (profile.topRise - profile.depth) / 2;
  const railLength = Math.hypot(stairRun, totalDrop);
  const railCenter = profile.landingLength + stairRun / 2;
  // Keep the main rail at full railLength and wrap sleeve caps over both ends.
  function cappedRail(lateral, rise, width, height) {
    const cap = Math.min(.14, railLength / 4);
    const sleeve = .004;
    addSlopedBox(group, entry, exit, heading, m.dark, lateral,
      meanFloor + rise, railCenter, width, height, railLength, stairSlope);
    for (const side of [-1, 1]) {
      const offset = side * (railLength - cap) / 2;
      const tip = addSlopedBox(group, entry, exit, heading, m.trim, lateral,
        meanFloor + rise - offset * Math.sin(stairSlope),
        railCenter + offset * Math.cos(stairSlope), width + sleeve, height + sleeve, cap, stairSlope);
      tip.userData.metroDetail = 'rail-cap';
    }
  }
  const stairLane = { lateral: -2.15*widthScale, width: 1.72*widthScale };
  for (const lateral of [
    stairLane.lateral - stairLane.width / 2,
    stairLane.lateral + stairLane.width / 2
  ]) {
    cappedRail(lateral, 1.12, .075, .075);
    addBoundary(entry,exit,lateral,profile.landingLength,profile.length,.12,baseY+profile.topRise,baseY+profile.topRise+1.2,baseY-profile.depth,baseY-profile.depth+1.2,'metro-stair-guard');
    for (let along = profile.landingLength; along <= profile.length; along += 1.8) {
      const y = baseY + localOffset(exit, lateral, along);
      addBox(group, entry, exit, heading, m.trim, lateral,
        y, along, 0.065, 0.92, 0.065);
      addCollision(entry, exit, lateral, along, 0.12, 0.12,
        y, y + 0.95);
    }
  }

  for (const lateral of [-0.22*widthScale, 1.55*widthScale]) {
    const beltWidth = 1.38*widthScale;
    addSlopedBox(group, entry, exit, heading, m.dark, lateral,
      meanFloor + 0.02, profile.landingLength + stairRun / 2,
      beltWidth, 0.12, Math.hypot(stairRun,totalDrop), stairSlope);
    for (const side of [-1, 1]) {
      const railLateral = lateral + side * (beltWidth / 2 + 0.12);
      addSlopedBox(group, entry, exit, heading, m.clearGlass, railLateral,
        meanFloor + 0.52, profile.landingLength + stairRun / 2,
        0.055, 0.92, Math.hypot(stairRun,totalDrop), stairSlope);
      cappedRail(railLateral, 1, .12, .1);
      const channel = addSlopedBox(group, entry, exit, heading, m.trim, railLateral,
        meanFloor + .125, railCenter, .095, .105, railLength, stairSlope);
      channel.userData.metroDetail = 'glass-channel';
      addBoundary(entry,exit,railLateral,profile.landingLength,profile.length,.18,baseY+profile.topRise,baseY+profile.topRise+1.1,baseY-profile.depth,baseY-profile.depth+1.1,'metro-escalator-guard');
    }
  }

  // Silver uprights and glass sidewalls follow the descending profile.
  const panelStep = 2;
  for (const lateral of [-profile.width / 2 + 0.12, profile.width / 2 - 0.12]) {
    for (let start = 0; start < profile.length; start += panelStep) {
      const end = Math.min(profile.length, start + panelStep);
      const middle = (start + end) / 2;
      const floorY = baseY + localOffset(exit, lateral, middle);
      const glassBottom = floorY + 0.28;
      const glassHeight = Math.max(0.2, roofBottom - glassBottom - 0.18);
      addBox(group, entry, exit, heading, m.clearGlass, lateral,
        glassBottom, middle, 0.055, glassHeight, end - start - 0.04);
      if (start % 4 !== 0 && end !== profile.length) {
        const bead = addBox(group, entry, exit, heading, m.trim, lateral,
          glassBottom, start, .076, glassHeight, .055);
        bead.userData.metroDetail = 'glass-bead';
      }
      addCollision(entry, exit, lateral, middle, 0.18, end - start,
        floorY, roofBottom);
      if (start % 4 === 0 || end === profile.length) {
        const postHeight = Math.max(0.6, roofBottom - floorY);
        addBox(group, entry, exit, heading, m.trim, lateral,
          floorY, start, 0.11, postHeight, 0.11);
        addCollision(entry, exit, lateral, start, 0.16, 0.16,
          floorY, roofBottom);
      }
    }
  }

  const backHeight = roofBottom - (baseY - profile.depth);
  addBox(group, entry, exit, heading, m.cream, 0,
    baseY - profile.depth, profile.length,
    profile.width, backHeight, 0.2);
  const endWallThickness=.24;
  addCollision(entry, exit, 0, profile.length, profile.width, endWallThickness,
    baseY - profile.depth, roofBottom);
  const endClearance=bodyBoundaryClearance({body:ACTOR_BODY,boundaryThickness:endWallThickness});
  const accessPoints=[-profile.approach-.4,0,profile.landingLength,profile.length-endClearance].map(along=>{const p=entrancePoint(exit,along,stairLane.lateral);return{...p,y:along< -profile.approach?sample(entry,p.x,p.z):baseY+entranceProfileOffset(profile,along),level:along<0?'地面':exit.id+'出入口',roadAccess:along< -profile.approach};});
  registerWalkConnection(entry,{id:`metro:${exit.stationName??''}:${exit.id}:walk`,spaceId:`metro:${exit.stationName??''}:${exit.id}`,kind:'entrance-stairs',width:stairLane.width,source:exit.source,terminal:'closed-modeled-run',points:accessPoints});
}

export function decorateMetroEntrances(group, entry, sample, m, sign, exits, size=entry?.terrain?.size??1024, options=null) {
  if (!group || !entry || typeof sample !== 'function' || !m) return;
  if (!Array.isArray(entry.furniture)) entry.furniture = [];
  const signMaterials = new Set();
  if (Array.isArray(exits)) {
    for (const exit of exits) {
      if (isEligible(entry, exit, size)){addOneExit(group, entry, sample, m, sign, exit, signMaterials);entry.surfaceMetroEvidence??=[];entry.surfaceMetroEvidence.push(exit);}
    }
  }
  if (options && typeof options === 'object' && Number.isFinite(options.hour)) {
    applyMetroEntranceNightGlow(m, options.hour, options.weather, signMaterials);
  }
  if (group.userData && typeof group.userData === 'object') {
    group.userData.updateMetroNightGlow = (hour = 12, weather = 'clear') =>
      applyMetroEntranceNightGlow(m, hour, weather, signMaterials);
  }
}
