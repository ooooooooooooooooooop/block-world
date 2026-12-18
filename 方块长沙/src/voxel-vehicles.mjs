import * as THREE from 'three';
import { createWedgeGeometry, createChamferBoxGeometry } from './voxel-wedge.mjs';

export const VEHICLE_MODELS = {
  // Nominal body dimensions in metres, excluding mirrors and roof fittings.
  sedan: { width: 1.8, length: 4.6, height: 1.45, halfAxle: 1.35, lampY: .48 },
  taxi: { width: 1.82, length: 4.72, height: 1.48, halfAxle: 1.39, lampY: .49 },
  suv: { width: 1.88, length: 4.7, height: 1.72, halfAxle: 1.39, lampY: .59 },
  bus: { width: 2.5, length: 10.9, height: 3.0, halfAxle: 2.76, lampY: 1.05 },
};

export const VEHICLE_CRAFT_PALETTE = Object.freeze({
  glass: 0x1d2e3d,
  glassBand: 0x141d26,
  skyReflection: 0x8bb4ca,
  rubber: 0x171a1f,
  trim: 0x262f37,
  chrome: 0xbac5cc,
  rimGunmetal: 0x45505a,
  hubSilver: 0xc2ccd4,
  headlight: 0xfff3d8,
  drl: 0xf7fbff,
  taillight: 0xd92b36,
  taxiPearlWhite: 0xf2f4f0,
  taxiLakeBlue: 0x2a93c7,
  taxiSignAmber: 0xffdc78,
  busMintWhite: 0xeaf4f0,
  busTealAccent: 0x2ca58d,
  busLedAmber: 0xffbf47,
  busAcShell: 0xe6ecea,
  privatePaints: Object.freeze({
    pearlWhite: 0xf1f1ed,
    obsidianBlack: 0x20262e,
    nebulaSilver: 0xc2cbd4,
    champagneGold: 0xd4c8b2,
    deepSeaBlue: 0x244666,
    restrainedBurgundy: 0x6d2630,
  }),
});

const {
  glass,
  glassBand,
  skyReflection: sky,
  rubber,
  trim,
  chrome,
  rimGunmetal,
  hubSilver,
  headlight,
  drl,
  taillight,
  taxiPearlWhite,
  taxiLakeBlue,
  taxiSignAmber,
  busMintWhite,
  busTealAccent,
  busLedAmber,
  busAcShell,
} = VEHICLE_CRAFT_PALETTE;

export function vehicleParts(type) {
  const { width: w, length: l, height: h, halfAxle: axle, lampY } = VEHICLE_MODELS[type];
  const bus = type === 'bus', suv = type === 'suv', taxi = type === 'taxi';
  const radius = bus ? .49 : suv ? .37 : .32;
  const belt = bus ? 1.68 : suv ? 1.05 : taxi ? .89 : .86;
  const stepInset = bus ? .055 : suv ? .14 : taxi ? .22 : .24;
  const cabin = bus ? l - .34 : suv ? 3.16 : taxi ? 2.72 : 2.66;
  const roofThickness = .098;
  const top = h - roofThickness, windowH = top - belt;
  const rear = bus ? 0 : suv ? -.38 : -.18;
  const parts = [];
  const box = (role, x, y, z, sx, sy, sz, color = null, glow = 0) =>
    parts.push({ role, x, y, z, sx, sy, sz, color, glow });
  const wheel = (role, x, y, z, depth, r, color) =>
    box(role, x, y, z, depth, 2 * r, 2 * r, color);

  // The sill above each axle and the narrower underbody leave a stepped wheel opening.
  box('underbody', 0, belt / 2 + .13, 0, w * .69, belt - .26, l - .13, trim);
  box('beltline', 0, (2 * radius + .03 + belt) / 2, 0, w, belt - 2 * radius - .03, l - .14);
  for (const [from, to] of [[-l / 2 + .09, -axle - radius], [-axle + radius, axle - radius], [axle + radius, l / 2 - .09]]) {
    box('body-panel', 0, (belt + .24) / 2, (from + to) / 2, w * .986, belt - .24, to - from);
  }
  for (const z of [-axle, axle]) for (const side of [-1, 1]) {
    const x = side * w * .465, depth = w * .15;
    wheel('tire', x, radius, z, depth, radius, rubber);
    wheel('rim', x + side * depth * .51, radius, z, .025, radius * .48, rimGunmetal);
    wheel('hub', x + side * (depth * .51 + .016), radius, z, .026, radius * .21, hubSilver);
  }
  for (const side of [-1, 1]) {
    const z = side * (l / 2 - .066), y = lampY;
    const bumperColor = bus ? 0x2d3840 : trim;
    const edgeColor = bus ? busMintWhite : taxi ? taxiPearlWhite : chrome;
    box('bumper', 0, bus ? .34 : .27, z, w * .95, .145, .124, bumperColor);
    box('bumper-edge', 0, bus ? .43 : .36, z, w * .86, .034, .131, edgeColor);
    for (const x of [-.34 * w, .34 * w]) {
      box('lamp-bezel', x, y, z, w * .28, bus ? .22 : .23, .12, 0x1a2127);
      box('lamp-lens', x, y, side * (l / 2 - .019), w * .24, side > 0 ? .16 : .14, .037,
        side > 0 ? headlight : taillight, side > 0 ? .22 : .35);
    }
  }
  box('grille', 0, lampY - (bus ? .04 : .01), l / 2 - .02, w * (bus ? .46 : .40), bus ? .36 : .22, .037, 0x182026);
  for (let row = -1; row <= 1; row++) {
    box('grille-slat', 0, lampY - (bus ? .04 : .01) + row * (bus ? .09 : .055), l / 2 - .0085,
      w * (bus ? .40 : .35), .017, .017, bus ? busMintWhite : chrome);
  }

  // Shared slot prefix: every model emits these roles in the same order so the
  // packed shader can map one slot index to one geometry type (box/chamfer/wedge/wheel).
  const cabinW = bus ? w : w * .87;
  const roofLen = bus ? cabin - .10 : cabin - 4 * stepInset + .14;
  const cabinCoreLen = bus ? cabin - .08 : Math.max(roofLen + .06, cabin - 2 * stepInset * .92);
  // One chamfered greenhouse replaces the three stepped cabin boxes.
  box('cabin-frame', 0, belt + windowH / 2, rear, cabinW - .04, windowH, cabinCoreLen, null);
  // Taxi hides a small painted roof under its pearl-white trim cap so painted slots stay aligned.
  if (taxi) box('roof-under', 0, top + roofThickness / 2 - .02, rear, cabinW - .08, roofThickness - .02, roofLen - .08, null);
  else box('roof', 0, top + roofThickness / 2, rear, cabinW, roofThickness, roofLen, null);
  // Sloped hood leading edge (painted wedge); the flat-nosed bus omits it.
  const wsFront = rear + cabin / 2, rbRear = rear - cabin / 2;
  if (!bus) {
    const hoodSpan = Math.min(.68, Math.max(.34, (l / 2 - wsFront) * .62));
    box('hood-slope', 0, belt - .012, l / 2 - hoodSpan / 2 - .03, w * .91, .10, hoodSpan, null);
  }

  // Glasshouse: one wedge per windshield / rear window with a sky reflection strip
  // along the upper edge, framed by thin wedge A/C pillars (taxi pillars are pearl white).
  const wsW = cabinW * .88, wsDepth = 2 * stepInset, wsY = belt + windowH / 2;
  const wsZ = wsFront - stepInset, rbZ = rbRear + stepInset;
  const slopeLen = Math.hypot(wsDepth, windowH);
  const offY = .006 * wsDepth / slopeLen, offZ = .006 * windowH / slopeLen;
  const stripH = windowH * .14, stripD = wsDepth * .14;
  box('windshield', 0, wsY, wsZ, wsW, windowH, wsDepth, glass);
  box('windshield-reflection', 0, belt + windowH * .91 + offY, wsFront - wsDepth * .91 + offZ, wsW * .94, stripH, stripD, sky);
  box('rear-window', 0, wsY, rbZ, wsW, windowH, wsDepth, glass);
  box('rear-window-reflection', 0, belt + windowH * .91 + offY, rbRear + wsDepth * .91 - offZ, wsW * .94, stripH, stripD, sky);
  const pillarColor = taxi ? taxiPearlWhite : 0x1b232a;
  for (const side of [-1, 1]) {
    const x = side * (wsW / 2 - .018);
    box('a-pillar', x, wsY + offY, wsZ + offZ, .078, windowH, wsDepth, pillarColor);
    box('c-pillar', x, wsY + offY, rbZ - offZ, .078, windowH, wsDepth, pillarColor);
  }

  // All model-specific or count-varying parts below are box slots.
  const sideSpan = cabin - 4 * stepInset - .20;
  for (const side of [-1, 1]) {
    const x = side * (cabinW / 2 - .008), bays = bus ? 5 : 2;
    const bay = sideSpan / bays;
    for (let i = 0; i < bays; i++) {
      const z = rear + (i - (bays - 1) / 2) * bay;
      box('side-window', x, belt + windowH * .49, z, .052, windowH * .84, bay - (bus ? .05 : .06), glass);
      box('window-reflection', x + side * .028, belt + windowH * .78, z, .008, .034, bay - .13, sky);
    }
    if (bus) {
      // Continuous panoramic dark window band connecting all side bays.
      box('window-band', side * (cabinW / 2 - .018), belt + windowH * .49, rear, .034, windowH * .88, sideSpan + .14, glassBand);
      // Fresh Changsha e-bus mint/teal waistline accent stripe.
      box('bus-livery-stripe', side * (w * .495), belt - .14, 0, .018, .12, l - .32, busTealAccent);
    } else {
      // Gloss-black B-pillar ties front and rear side glass into a sleek greenhouse.
      box('b-pillar', side * (cabinW / 2 - .007), belt + windowH * .49, rear + .04, .048, windowH * .86, .09, glassBand);
      if (!taxi) {
        box('window-sill', side * (cabinW / 2 + .005), belt + .024, rear, .014, .022, sideSpan + .06, chrome);
      }
    }
    const mirrorColor = taxi ? taxiPearlWhite : bus ? 0x232d35 : trim;
    box('mirror', side * (w / 2 + .04), belt + .075, rear + cabin * .38, .16, .12, .19, mirrorColor);
    if (suv) box('roof-rail', side * w * .31, top + .135, rear, .078, .095, roofLen * .82, chrome);
    if (taxi) {
      box('two-tone-stripe', side * w * .498, belt - .095, 0, .022, .17, l - .26, taxiPearlWhite);
      box('taxi-accent-stripe', side * w * .499, belt - .205, 0, .016, .045, l - .34, taxiLakeBlue);
    }
  }

  // Wipers, door seams/handles, side skirts and wheel-arch lips (all box trim slots).
  const seamBottom = radius + .12, seamTop = belt - .03, seamH = Math.max(.1, seamTop - seamBottom);
  const seamY = (seamBottom + seamTop) / 2;
  const skirtZ = Math.max(.3, (axle - radius) * 1.54), archZ = radius * 1.56, archY = 2 * radius + .035;
  for (const side of [-1, 1]) {
    box('wiper', side * wsW * .20, belt + .03, wsFront - .03, wsW * .34, .016, .026, rubber);
    const doorSeams = bus ? [-.35, 3.85] : [-axle * .30, axle * .34];
    for (const z of doorSeams) {
      box('door-seam', side * (w / 2 + .002), bus ? belt * .54 : seamY, z, .012, bus ? belt * .78 : seamH, bus ? .024 : .016, trim);
    }
    if (bus) {
      box('door-handle', side * (w / 2 + .008), belt * .54, 3.85 + .42, .016, belt * .72, .018, 0x2f3b44);
    } else {
      for (const z of [-axle * .18, axle * .22]) {
        box('door-handle', side * (w / 2 + .013), belt - .072, z, .024, .024, .125, chrome);
      }
    }
    box('side-skirt', side * w * .488, bus ? .23 : .19, 0, .036, suv ? .085 : .065, skirtZ, trim);
    for (const z of [-axle, axle]) {
      box('wheel-arch', side * (w / 2 + .003), archY, z, suv ? .038 : .03, suv ? .048 : .034, archZ, trim);
    }
  }

  if (bus) {
    box('destination-housing', 0, top + .018, l / 2 - .14, w * .84, .24, .22, glassBand);
    box('destination-strip', 0, top + .018, l / 2 - .022, w * .74, .14, .027, busLedAmber, .8);
    for (const z of [-2.65, .15, 2.55]) box('ac-pod', 0, top + .135, z, w * .58, .18, 1.24, busAcShell);
    box('tail-bar', 0, lampY + .18, -(l / 2 - .015), w * .82, .065, .026, taillight, .45);
  } else {
    // Sculpted lower aero lip / skid plate, front DRL strips and full-width rear light bar.
    const lipColor = suv ? 0x9aa6ad : trim;
    box(suv ? 'front-skid' : 'front-lip', 0, .18, l / 2 - .075, w * .84, .065, .10, lipColor);
    box(suv ? 'rear-skid' : 'rear-diffuser', 0, .185, -(l / 2 - .075), w * .84, .07, .10, lipColor);
    for (const side of [-1, 1]) {
      box('lamp-drl', side * w * .34, lampY + .105, l / 2 - .014, w * .23, .032, .024, drl, .42);
    }
    box('tail-bar', 0, lampY + .035, -(l / 2 - .014), w * .84, .048, .024, taillight, .45);
    if (!suv && !taxi) {
      box('trunk-lip', 0, belt + .015, -(l / 2 - .12), w * .86, .03, .08, glassBand);
    }
  }

  if (taxi) {
    // Pearl-white roof cap in the trim batch; sits over the hidden roof-under.
    box('roof', 0, h - roofThickness / 2, rear, cabinW, roofThickness, roofLen, taxiPearlWhite);
    box('taxi-sign-base', 0, top + .105, rear, .78, .055, .32, glassBand);
    box('taxi-sign', 0, top + .19, rear, .72, .19, .28, taxiSignAmber, .65);
  }
  return parts;
}

// The four archetypes share slot topology. Each vertex selects just
// one prebuilt position and trim colour using the instance's model index.
export function createVehicleModelBatch(painted, capacity, lighting) {
  const box = new THREE.BoxGeometry();
  const wheel = new THREE.CylinderGeometry(.5, .5, 1, 12).rotateZ(Math.PI / 2);
  // Vehicles here drive toward +Z, so front-facing slopes (windshield, hood,
  // A-pillars) use the unit wedge turned half a turn around Y, while
  // rear-facing slopes (rear window, C-pillars) use the base wedge.
  const rearSlope = createWedgeGeometry();
  const frontSlope = createWedgeGeometry().rotateY(Math.PI);
  const cabinChamfer = createChamferBoxGeometry(.16);
  const roofChamfer = createChamferBoxGeometry(.22);
  const FRONT_SLOPE = new Set(['windshield', 'windshield-reflection', 'hood-slope', 'a-pillar']);
  const REAR_SLOPE = new Set(['rear-window', 'rear-window-reflection', 'c-pillar']);
  const geometryFor = role => {
    if (['tire', 'rim', 'hub'].includes(role)) return wheel;
    if (FRONT_SLOPE.has(role)) return frontSlope;
    if (REAR_SLOPE.has(role)) return rearSlope;
    if (role === 'cabin-frame') return cabinChamfer;
    if (role === 'roof') return roofChamfer;
    return box;
  };
  const models = Object.keys(VEHICLE_MODELS).map(type => vehicleParts(type).filter(p => (p.color === null) === painted));
  const partCount = Math.max(...models.map(parts => parts.length));
  const normals = [], uvs = [], indices = [];
  // Slot geometry is chosen from the shared model-zero role, so every model's
  // part at a given slot is rendered with the same primitive.
  const slots = Array.from({ length: partCount }, (_, i) => geometryFor(models[0][i]?.role));
  const geometry = new THREE.BufferGeometry();
  const color = new THREE.Color();
  Object.values(VEHICLE_MODELS).forEach(({ width, height, length }, model) => {
    const positions = [], colors = [];
    for (let slot = 0; slot < partCount; slot++) {
      const part = models[model][slot];
      const source = slots[slot].attributes;
      color.setHex(part?.color ?? 0xffffff);
      for (let i = 0; i < source.position.count; i++) {
        positions.push(...(part ? [
          (part.x + part.sx * source.position.getX(i)) / width,
          (part.y + part.sy * source.position.getY(i)) / height - .5,
          (part.z + part.sz * source.position.getZ(i)) / length,
          part.glow,
        ] : [0, 0, 0, 0]));
        if (!painted) colors.push(color.r, color.g, color.b);
      }
    }
    geometry.setAttribute('variantPosition' + model, new THREE.Float32BufferAttribute(positions, 4));
    if (!painted) geometry.setAttribute('variantTint' + model, new THREE.Float32BufferAttribute(colors, 3));
  });
  let offset = 0;
  for (const slot of slots) {
    for (const i of slot.index.array) indices.push(i + offset);
    normals.push(...slot.attributes.normal.array);
    uvs.push(...slot.attributes.uv.array);
    offset += slot.attributes.position.count;
  }
  box.dispose(); wheel.dispose();
  rearSlope.dispose(); frontSlope.dispose(); cabinChamfer.dispose(); roofChamfer.dispose();
  geometry.setIndex(indices);
  for (const [name, values, size] of [['normal', normals, 3], ['uv', uvs, 2]]) {
    geometry.setAttribute(name, new THREE.Float32BufferAttribute(values, size));
  }
  // Keep a conventional position buffer for geometry inspection and bounds.
  const nominal = geometry.getAttribute('variantPosition0');
  const position = new THREE.Float32BufferAttribute(new Float32Array(nominal.count * 3), 3);
  for (let i = 0; i < nominal.count; i++) position.setXYZ(i, nominal.getX(i), nominal.getY(i), nominal.getZ(i));
  geometry.setAttribute('position', position);
  geometry.setAttribute('vehicleModel', new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1)
    .setUsage(THREE.DynamicDrawUsage));
  const material = new THREE.MeshLambertMaterial();
  material.customProgramCacheKey = () => painted ? 'voxel-traffic-paint-v3' : 'voxel-traffic-trim-v3';
  material.onBeforeCompile = shader => {
    const select = attr => `(vehicleModel<1.5 ? (vehicleModel<.5 ? ${attr}0 : ${attr}1) : (vehicleModel<2.5 ? ${attr}2 : ${attr}3))`;
    const positions = 'attribute vec4 variantPosition0, variantPosition1, variantPosition2, variantPosition3;\n';
    const paintVaryings = 'varying float vVehicleModel; varying float vLocalY; varying vec3 vLocalNormal;\n';
    const trimVaryings = 'varying vec3 vehicleTint; varying vec2 vehicleSignUV; varying float vehicleGlow; varying vec3 vLocalNormal;\n';
    shader.vertexShader = positions + 'attribute float vehicleModel;\n' + (painted ? paintVaryings :
      'attribute vec3 variantTint0, variantTint1, variantTint2, variantTint3;\n' + trimVaryings) + shader.vertexShader
      .replace('#include <begin_vertex>', `vec4 part = ${select('variantPosition')};
        vec3 transformed = part.xyz;
        vLocalNormal = normal;
        ${painted ? `vVehicleModel = vehicleModel;
        vLocalY = clamp(part.y + 0.5, 0.0, 1.0);` : `vehicleTint = ${select('variantTint')};
        vehicleGlow = part.w;
        vehicleSignUV = abs(normal.z) > .5 ? uv : vec2(-1.0);`}`);
    if (painted) {
      shader.fragmentShader = paintVaryings + shader.fragmentShader
        .replace('#include <color_fragment>', `#include <color_fragment>
          if (vVehicleModel > 2.5) {
            // Changsha modern pure-electric bus: fresh mint-teal lower gradient + pearl white upper body.
            vec3 lowerGrad = mix(vec3(0.055, 0.34, 0.30), vec3(0.16, 0.56, 0.48), smoothstep(0.08, 0.38, vLocalY));
            vec3 upperWhite = vec3(0.83, 0.88, 0.86);
            diffuseColor.rgb = mix(lowerGrad, upperWhite, smoothstep(0.36, 0.41, vLocalY));
          } else if (vVehicleModel > 0.5 && vVehicleModel < 1.5) {
            // Changsha blue-white NEV taxi: crisp lake blue / ocean blue body paired with pearl-white trim.
            float tone = step(0.18, diffuseColor.b);
            diffuseColor.rgb = mix(vec3(0.032, 0.275, 0.54), vec3(0.022, 0.225, 0.49), tone);
          } else {
            // Restrained modern private car / SUV paint palette (pearl white, obsidian black,
            // nebula silver, light champagne gold, deep sea blue, restrained burgundy).
            vec3 c = diffuseColor.rgb;
            if (c.r > 0.65 && c.g > 0.60) {
              diffuseColor.rgb = vec3(0.88, 0.88, 0.85);
            } else if (c.r > 0.30 && c.b > 0.42) {
              diffuseColor.rgb = vec3(0.54, 0.60, 0.66);
            } else if (c.r > c.g * 1.9 && c.r > 0.25) {
              diffuseColor.rgb = vec3(0.155, 0.022, 0.032);
            } else if (c.g > c.r && c.g > c.b && c.r > 0.10) {
              diffuseColor.rgb = vec3(0.66, 0.58, 0.44);
            } else if (c.b > 0.22 && c.g > 0.18) {
              diffuseColor.rgb = vec3(0.020, 0.062, 0.135);
            } else {
              diffuseColor.rgb = vec3(0.016, 0.022, 0.032);
            }
          }
          float bodyShade = mix(0.84, 1.04, smoothstep(0.05, 0.88, vLocalY));
          float clearcoat = pow(max(vLocalNormal.y, 0.0), 2.0) * 0.04;
          diffuseColor.rgb = diffuseColor.rgb * bodyShade + vec3(clearcoat * 0.85, clearcoat * 0.92, clearcoat);`);
      return;
    }
    shader.uniforms.vehicleLighting = lighting;
    shader.fragmentShader = 'uniform float vehicleLighting;\n' + trimVaryings + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb *= vehicleTint;
        float signInk = 0.0;
        if (abs(vehicleGlow - .65) < .01) {
          vec2 pixel = (vehicleSignUV - vec2(.08, .14)) * vec2(18.0, 7.0);
          if (pixel.x >= 0.0 && pixel.x < 15.0 && pixel.y >= 0.0 && pixel.y < 5.0) {
            int column = int(pixel.x), row = 4 - int(pixel.y);
            int letter = column / 4, glyphX = column % 4;
            // Each three-bit row is stored from top to bottom, leftmost bit first.
            int glyph = letter == 0 ? 9367 : letter == 1 ? 23530 : letter == 2 ? 23213 : 29847;
            if (glyphX < 3) signInk = float((glyph >> (3 * row + 2 - glyphX)) & 1);
          }
        }
        if (abs(vehicleGlow - .8) < .01 && vehicleSignUV.x >= 0.0) {
          float ledScan = 0.86 + 0.14 * step(0.32, fract(vehicleSignUV.y * 6.0));
          diffuseColor.rgb *= ledScan;
        }
        diffuseColor.rgb *= mix(1.0, .09, signInk);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float activeGlow = abs(vehicleGlow - .8) < .01 ? max(vehicleLighting, 0.35)
          : abs(vehicleGlow - .65) < .01 ? max(vehicleLighting, 0.28) : vehicleLighting;
        totalEmissiveRadiance += diffuseColor.rgb * (vehicleGlow * activeGlow);`);
  };
  return new THREE.InstancedMesh(geometry, material, capacity);
}
