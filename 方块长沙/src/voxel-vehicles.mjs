import * as THREE from 'three';
import { createWedgeGeometry, createChamferBoxGeometry } from './voxel-wedge.mjs';

export const VEHICLE_MODELS = {
  // Nominal body dimensions in metres, excluding mirrors and roof fittings.
  sedan: { width: 1.8, length: 4.6, height: 1.45, halfAxle: 1.35, lampY: .48 },
  taxi: { width: 1.82, length: 4.72, height: 1.48, halfAxle: 1.39, lampY: .49 },
  suv: { width: 1.88, length: 4.7, height: 1.72, halfAxle: 1.39, lampY: .59 },
  bus: { width: 2.5, length: 10.9, height: 3.0, halfAxle: 2.76, lampY: 1.05 },
};
const glass = 0x304757, sky = 0x668697, rubber = 0x1d2025, trim = 0x333d44;

export function vehicleParts(type) {
  const {width:w,length:l,height:h,halfAxle:axle,lampY} = VEHICLE_MODELS[type];
  const bus = type === 'bus', suv = type === 'suv', taxi = type === 'taxi';
  const radius = bus ? .49 : suv ? .37 : .32;
  const belt = bus ? 1.68 : suv ? 1.06 : taxi ? .90 : .87;
  const cabin = bus ? l-.38 : suv ? 3.12 : taxi ? 2.58 : 2.48;
  const roofThickness = .098;
  const top = h-roofThickness, windowH = top-belt;
  const rear = bus ? 0 : suv ? -.42 : -.20;
  const parts = [];
  const box = (role,x,y,z,sx,sy,sz,color=null,glow=0) =>
    parts.push({role,x,y,z,sx,sy,sz,color,glow});
  const wheel = (role,x,y,z,depth,r,color) =>
    box(role,x,y,z,depth,2*r,2*r,color);

  // The sill above each axle and the narrower underbody leave a stepped wheel opening.
  box('underbody',0,belt/2+.13,0,w*.69,belt-.26,l-.13,trim);
  box('beltline',0,(2*radius+.03+belt)/2,0,w,belt-2*radius-.03,l-.14);
  for(const [from,to] of [[-l/2+.09,-axle-radius],[-axle+radius,axle-radius],[axle+radius,l/2-.09]]){
    box('body-panel',0,(belt+.24)/2,(from+to)/2,w*.986,belt-.24,to-from);
  }
  for(const z of [-axle,axle]) for(const side of [-1,1]){
    const x = side*w*.465, depth = w*.15;
    wheel('tire',x,radius,z,depth,radius,rubber);
    wheel('rim',x+side*depth*.51,radius,z,.025,radius*.445,0xa8b2b3);
    wheel('hub',x+side*(depth*.51+.016),radius,z,.026,radius*.185,0x526069);
  }
  for(const side of [-1,1]){
    const z = side*(l/2-.066), y = lampY;
    box('bumper',0,bus?.35:.28,z,w*.95,.14,.124,trim);
    box('bumper-edge',0,bus?.43:.36,z,w*.84,.036,.131,0x889398);
    for(const x of [-.34*w,.34*w]){
      box('lamp-bezel',x,y,z,w*.277,.25,.12,trim);
      box('lamp-lens',x,y,side*(l/2-.019),w*.23,side>0?.18:.15,.037,side>0?0xe4e6cc:0xcb3840);
    }
  }
  box('grille',0,lampY,l/2-.02,w*.39,bus?.43:.23,.037,0x202a30);
  for(let row=-1;row<=1;row++){
    box('grille-slat',0,lampY+row*(bus?.1:.06),l/2-.0085,w*.34,.018,.017,0x8a9699);
  }
  // Shared slot prefix: every model emits these roles in the same order so the
  // packed shader can map one slot index to one geometry type (box/chamfer/wedge/wheel).
  const cabinW = bus ? w : w*.87, stepInset = bus ? .035 : suv ? .074 : .13;
  const roofLen = cabin-(bus?.05:suv?.24:.53);
  // One chamfered greenhouse replaces the three stepped cabin boxes.
  box('cabin-frame',0,belt+windowH/2,rear,cabinW-.04,windowH,cabin,null);
  // Taxi hides a small painted roof under its white trim cap so painted slots stay aligned.
  if(taxi) box('roof-under',0,top+roofThickness/2-.02,rear,cabinW-.08,roofThickness-.02,roofLen-.08,null);
  else box('roof',0,top+roofThickness/2,rear,cabinW,roofThickness,roofLen,null);
  // Sloped hood leading edge (painted wedge); the flat-nosed bus omits it.
  if(!bus) box('hood-slope',0,belt-.01,l/2-.17,w*.88,.09,.22,null);

  // Glasshouse: one wedge per windshield / rear window with a sky reflection strip
  // along the upper edge, framed by thin wedge A/C pillars (taxi pillars are white).
  const wsW = cabinW*.87, wsDepth = 2*stepInset, wsY = belt+windowH/2;
  const wsFront = rear+cabin/2, rbRear = rear-cabin/2;
  const wsZ = wsFront-stepInset, rbZ = rbRear+stepInset;
  const slopeLen = Math.hypot(wsDepth,windowH);
  const offY = .006*wsDepth/slopeLen, offZ = .006*windowH/slopeLen;
  const stripH = windowH*.12, stripD = wsDepth*.12;
  box('windshield',0,wsY,wsZ,wsW,windowH,wsDepth,glass);
  box('windshield-reflection',0,belt+windowH*.92+offY,wsFront-wsDepth*.92+offZ,wsW*.94,stripH,stripD,sky);
  box('rear-window',0,wsY,rbZ,wsW,windowH,wsDepth,glass);
  box('rear-window-reflection',0,belt+windowH*.92+offY,rbRear+wsDepth*.92-offZ,wsW*.94,stripH,stripD,sky);
  const pillarColor = taxi ? 0xeff0e4 : 0x2b353c;
  for(const side of [-1,1]){
    const x = side*(wsW/2-.02);
    box('a-pillar',x,wsY+offY,wsZ+offZ,.085,windowH,wsDepth,pillarColor);
    box('c-pillar',x,wsY+offY,rbZ-offZ,.085,windowH,wsDepth,pillarColor);
  }

  // All model-specific or count-varying parts below are box slots.
  for(const side of [-1,1]){
    const x = side*(cabinW/2-.01), bays = bus ? 5 : 2;
    const bay = (cabin-4*stepInset-.25)/bays;
    for(let i=0;i<bays;i++){
      const z = rear+(i-(bays-1)/2)*bay;
      box('side-window',x,belt+windowH*.48,z,.055,windowH*.83,bay-.065,glass);
      box('window-reflection',x+side*.029,belt+windowH*.76,z,.008,.032,bay-.14,sky);
    }
    box('mirror',side*(w/2+.04),belt+.08,rear+cabin*.39,.17,.13,.20,trim);
    if(suv)box('roof-rail',side*w*.30,top+.135,rear,.085,.10,cabin*.74,trim);
    if(taxi)box('two-tone-stripe',side*w*.498,belt-.09,0,.022,.16,l-.28,0xeff0e4);
  }
  // Wipers, door seams/handles, side skirts and wheel-arch lips (all box trim slots).
  const seamBottom = radius+.12, seamTop = belt-.03, seamH = Math.max(.1,seamTop-seamBottom);
  const seamY = (seamBottom+seamTop)/2;
  const skirtZ = Math.max(.3,(axle-radius)*1.5), archZ = radius*1.5, archY = 2*radius+.035;
  for(const side of [-1,1]){
    box('wiper',side*wsW*.20,belt+.03,wsFront-.03,wsW*.34,.016,.026,0x1d2025);
    for(const z of [-axle*.30,axle*.34]) box('door-seam',side*(w/2+.002),seamY,z,.012,seamH,.016,trim);
    box('door-handle',side*(w/2+.014),belt-.075,axle*.16,.028,.026,.135,0x8b979b);
    box('side-skirt',side*w*.488,.195,0,.036,.07,skirtZ,trim);
    for(const z of [-axle,axle]) box('wheel-arch',side*(w/2+.003),archY,z,.03,.034,archZ,trim);
  }
  if(bus){
    box('destination-housing',0,top+.022,l/2-.14,w*.83,.24,.22,trim);
    box('destination-strip',0,top+.022,l/2-.023,w*.73,.14,.027,0xf5b854,.8);
    for(const z of [-2.65,.1,2.5])box('ac-pod',0,top+.14,z,w*.55,.19,1.18,0xd3dad4);
  }
  if(taxi){
    // White roof cap in the trim batch; sits slightly over the hidden roof-under.
    box('roof',0,h-roofThickness/2,rear,cabinW,roofThickness,roofLen,0xeff0e4);
    box('taxi-sign',0,top+.18,rear,.74,.22,.30,0xffd970,.65);
  }
  return parts;
}

// The four archetypes share slot topology. Each vertex selects just
// one prebuilt position and trim colour using the instance's model index.
export function createVehicleModelBatch(painted, capacity, lighting) {
  const box = new THREE.BoxGeometry();
  const wheel = new THREE.CylinderGeometry(.5,.5,1,12).rotateZ(Math.PI/2);
  // Vehicles here drive toward +Z, so front-facing slopes (windshield, hood,
  // A-pillars) use the unit wedge turned half a turn around Y, while
  // rear-facing slopes (rear window, C-pillars) use the base wedge.
  const rearSlope = createWedgeGeometry();
  const frontSlope = createWedgeGeometry().rotateY(Math.PI);
  const cabinChamfer = createChamferBoxGeometry(.10);
  const roofChamfer = createChamferBoxGeometry(.18);
  const FRONT_SLOPE = new Set(['windshield','windshield-reflection','hood-slope','a-pillar']);
  const REAR_SLOPE = new Set(['rear-window','rear-window-reflection','c-pillar']);
  const geometryFor = role => {
    if (['tire','rim','hub'].includes(role)) return wheel;
    if (FRONT_SLOPE.has(role)) return frontSlope;
    if (REAR_SLOPE.has(role)) return rearSlope;
    if (role === 'cabin-frame') return cabinChamfer;
    if (role === 'roof') return roofChamfer;
    return box;
  };
  const models=Object.keys(VEHICLE_MODELS).map(type=>vehicleParts(type).filter(p=>(p.color===null)===painted));
  const partCount=Math.max(...models.map(parts=>parts.length));
  const normals = [], uvs = [], indices = [];
  // Slot geometry is chosen from the shared model-zero role, so every model's
  // part at a given slot is rendered with the same primitive.
  const slots=Array.from({length:partCount},(_,i)=>geometryFor(models[0][i]?.role));
  const geometry = new THREE.BufferGeometry();
  const color = new THREE.Color();
  Object.values(VEHICLE_MODELS).forEach(({width,height,length}, model)=>{
    const positions=[], colors=[];
    for(let slot=0;slot<partCount;slot++){
      const part=models[model][slot];
      const source=slots[slot].attributes;
      color.setHex(part?.color ?? 0xffffff);
      for(let i=0;i<source.position.count;i++){
        positions.push(...(part?[
          (part.x+part.sx*source.position.getX(i))/width,
          (part.y+part.sy*source.position.getY(i))/height-.5,
          (part.z+part.sz*source.position.getZ(i))/length,
          part.glow,
        ]:[0,0,0,0]));
        if(!painted)colors.push(color.r,color.g,color.b);
      }
    }
    geometry.setAttribute('variantPosition'+model,new THREE.Float32BufferAttribute(positions,4));
    if(!painted)geometry.setAttribute('variantTint'+model,new THREE.Float32BufferAttribute(colors,3));
  });
  let offset=0;
  for(const slot of slots){
    for(const i of slot.index.array)indices.push(i+offset);
    normals.push(...slot.attributes.normal.array);
    uvs.push(...slot.attributes.uv.array);
    offset+=slot.attributes.position.count;
  }
  box.dispose();wheel.dispose();
  rearSlope.dispose();frontSlope.dispose();cabinChamfer.dispose();roofChamfer.dispose();
  geometry.setIndex(indices);
  for(const [name,values,size] of [['normal',normals,3],['uv',uvs,2]]){
    geometry.setAttribute(name,new THREE.Float32BufferAttribute(values,size));
  }
  // Keep a conventional position buffer for geometry inspection and bounds.
  const nominal=geometry.getAttribute('variantPosition0');
  const position=new THREE.Float32BufferAttribute(new Float32Array(nominal.count*3),3);
  for(let i=0;i<nominal.count;i++)position.setXYZ(i,nominal.getX(i),nominal.getY(i),nominal.getZ(i));
  geometry.setAttribute('position',position);
  geometry.setAttribute('vehicleModel',new THREE.InstancedBufferAttribute(new Float32Array(capacity),1)
    .setUsage(THREE.DynamicDrawUsage));
  const material = new THREE.MeshLambertMaterial();
  material.customProgramCacheKey = () => painted?'voxel-traffic-paint-v2':'voxel-traffic-trim-v2';
  material.onBeforeCompile = shader => {
    const select=attr=>`(vehicleModel<1.5 ? (vehicleModel<.5 ? ${attr}0 : ${attr}1) : (vehicleModel<2.5 ? ${attr}2 : ${attr}3))`;
    const positions='attribute vec4 variantPosition0, variantPosition1, variantPosition2, variantPosition3;\n';
    const trimVaryings='varying vec3 vehicleTint; varying vec2 vehicleSignUV; varying float vehicleGlow;\n';
    shader.vertexShader = positions+'attribute float vehicleModel;\n'+(painted?'':
      'attribute vec3 variantTint0, variantTint1, variantTint2, variantTint3;\n'+trimVaryings)+shader.vertexShader
      .replace('#include <begin_vertex>',`vec4 part = ${select('variantPosition')};
        vec3 transformed = part.xyz;
        ${painted?'':`vehicleTint = ${select('variantTint')};
        vehicleGlow = part.w;
        vehicleSignUV = abs(normal.z) > .5 ? uv : vec2(-1.0);`}`);
    if(painted)return;
    shader.uniforms.vehicleLighting = lighting;
    shader.fragmentShader = 'uniform float vehicleLighting;\n'+trimVaryings+shader.fragmentShader
      .replace('#include <color_fragment>',`#include <color_fragment>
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
        diffuseColor.rgb *= mix(1.0, .09, signInk);`)
      .replace('#include <emissivemap_fragment>',`#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * (vehicleGlow * vehicleLighting);`);
  };
  return new THREE.InstancedMesh(geometry,material,capacity);
}
