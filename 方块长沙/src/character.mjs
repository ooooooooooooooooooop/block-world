import * as THREE from 'three';
import {createPixelPalette,boxSurfaceUV} from './pixel-surfaces.mjs';

export const CHARACTER_PART_BUDGET = 48;
export const CHARACTER_SURFACE_PART_LIMITS = {cloth:20,skin:5,flat:7,hair:7,leather:4,glow:1};
const PERSON_SCALE=.9;

const SKINS = [0xd9aa84, 0xe8c09c, 0xb98262, 0xc99773, 0x95644e, 0x71483b];
const TROUSERS = [0x35475b, 0x4c4d48, 0x53644e, 0x333138, 0x7a6755, 0x62576b, 0x526771, 0x272f37];
const HAIR = [0x302923, 0x4b332a, 0x65452f, 0x211d24, 0x89817b, 0x966747];
const EYE_WHITE = 0xf4ead8;
const EYE_INK = 0x28292b;
const SHOE = 0x24272a;

function material(color,kind,surfaces) {
  const m=new THREE.MeshLambertMaterial({color,map:kind?surfaces.texture(kind):null});
  m.userData.pixelSurface=kind||'flat';return m;
}

function box(parent, name, width, height, depth, x, y, z, mat) {
  const geometry=new THREE.BoxGeometry(width,height,depth);
  if(mat.map)boxSurfaceUV(geometry,mat.map.userData.repeatMetres/PERSON_SCALE);
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addHair(root, style, mat) {
  // The face points toward local -Z. Every style keeps a broad cap and a
  // readable silhouette when viewed from the back-follow camera.
  box(root, 'hair-cap', 0.64, 0.19, 0.57, 0, 2.045, 0.015, mat);
  if (style === 0) {
    box(root, 'hair-fringe', 0.40, 0.13, 0.085, -0.035, 1.985, -0.292, mat);
    for (const side of [-1, 1]) {
      box(root, 'hair-temple', 0.095, 0.25, 0.48, side * 0.272, 1.855, 0.005, mat);
    }
  } else if (style === 1) {
    box(root, 'hair-fringe', 0.49, 0.14, 0.09, 0.03, 1.985, -0.295, mat);
    box(root, 'hair-back', 0.59, 0.34, 0.12, 0, 1.765, 0.29, mat);
    for (const side of [-1, 1]) {
      box(root, 'hair-long-side', 0.12, 0.37, 0.48, side * 0.268, 1.785, 0.01, mat);
    }
    box(root, 'hair-tie', 0.15, 0.12, 0.15, 0.045, 1.79, 0.385, mat);
    box(root, 'hair-tail', 0.17, 0.25, 0.16, 0.045, 1.59, 0.385, mat);
  } else if (style === 2) {
    box(root, 'hair-swept-fringe', 0.42, 0.17, 0.10, -0.07, 1.99, -0.296, mat);
    box(root, 'hair-swept-lock', 0.20, 0.23, 0.12, 0.145, 1.91, -0.282, mat);
    box(root, 'hair-side-part', 0.21, 0.10, 0.55, 0.145, 2.13, 0.015, mat);
    box(root, 'hair-back', 0.58, 0.20, 0.11, 0, 1.80, 0.30, mat);
    for (const side of [-1, 1]) {
      box(root, 'hair-temple', 0.09, 0.22, 0.47, side * 0.272, 1.87, 0.005, mat);
    }
  } else if (style === 3) {
    box(root,'hair-crop',.56,.10,.53,0,1.925,.035,mat);
    box(root,'hair-crop-fringe',.30,.08,.09,.08,1.96,-.28,mat);
  } else if (style === 4) {
    box(root,'hair-bun',.24,.23,.22,0,2.05,.29,mat);
    box(root,'hair-bun-fringe',.48,.11,.09,0,1.97,-.29,mat);
    box(root,'hair-bun-back',.54,.25,.10,0,1.84,.28,mat);
  } else {
    for(const side of [-1,1]){
      box(root,'hair-bob-side',.12,.35,.48,side*.26,1.79,.02,mat);
      box(root,'hair-bob-tip',.15,.12,.36,side*.25,1.58,.075,mat);
    }
    box(root,'hair-bob-back',.59,.34,.12,0,1.77,.29,mat);
  }
}

/** Create an original block-style person with feet on y=0 and face toward -Z. */
export function makeBlockPerson(isNpc = false, color = 0x4d88b2, variant = 0, options = {}) {
  if(typeof isNpc==='object'&&isNpc!==null){
    options=isNpc;
    ({isNpc=false,shirt:color=0x4d88b2,variant=0}=options);
  }
  const {surfaces=createPixelPalette(),appearance}=options;
  const style = ((Math.trunc(Number(variant) || 0) % 3) + 3) % 3;
  const shirtColor = new THREE.Color(color);
  const shirt = material(shirtColor,'cloth',surfaces);
  const skin = material(SKINS[appearance?.skin??style],'skin',surfaces);
  const trousers = material(TROUSERS[appearance?.trousers??style],'cloth',surfaces);
  const hair = material(HAIR[appearance?.hair??style],'hair',surfaces);
  const trimColor = shirtColor.clone().getHSL({}).l < 0.42
    ? shirtColor.clone().lerp(new THREE.Color(0xffffff), 0.52)
    : shirtColor.clone().lerp(new THREE.Color(0x20242a), 0.34);
  const trim = material(trimColor,'cloth',surfaces);
  const eyeWhite = material(EYE_WHITE,null,surfaces);
  const ink = material(EYE_INK,null,surfaces);
  const shoe = material(SHOE,'leather',surfaces);
  const root = new THREE.Group();
  root.name = isNpc ? 'block-person-npc' : 'block-person-player';

  // Wide shoulders and a full-height torso keep the head/body ratio balanced.
  box(root, 'shirt-body', 0.72, 0.72, 0.41, 0, 1.12, 0, shirt);
  box(root, 'neck', 0.23, 0.19, 0.23, 0, 1.535, 0, skin);
  box(root, 'shirt-collar', 0.32, 0.10, 0.42, 0, 1.475, -0.015, trim);
  box(root, 'shirt-placket', 0.075, 0.44, 0.028, 0, 1.13, -0.222, trim);
  box(root, 'shirt-button', 0.035, 0.035, 0.022, 0, 1.12, -0.244, eyeWhite);
  box(root, 'shirt-pocket', 0.15, 0.16, 0.035, -0.225, 1.28, -0.225, trim);

  // Broad square head, with a small nose and clear eyes on the -Z face.
  box(root, 'head', 0.58, 0.56, 0.51, 0, 1.79, 0, skin);
  for (const side of [-1, 1]) {
    box(root, 'eye-white', 0.095, 0.075, 0.026, side * 0.135, 1.825, -0.269, eyeWhite);
    box(root, 'eye-pupil', 0.046, 0.056, 0.022, side * 0.135, 1.82, -0.293, ink);
  }
  box(root, 'nose', 0.075, 0.09, 0.08, 0, 1.735, -0.294, skin);
  box(root, 'mouth', 0.105, 0.027, 0.025, 0, 1.655, -0.27, ink);
  addHair(root, appearance?.style??style, hair);

  const arms = [];
  const legs = [];
  const knees = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.name = side < 0 ? 'arm-left' : 'arm-right';
    arm.position.set(side * 0.405, 1.40, 0);
    root.add(arm);
    box(arm, 'sleeve', 0.29, 0.62, 0.36, 0, -0.28, 0, shirt);
    box(arm, 'sleeve-cuff', 0.295, 0.075, 0.37, 0, -0.60, 0, trim);
    box(arm, 'hand', 0.18, 0.17, 0.21, 0, -0.72, -0.012, skin);
    arms.push(arm);

    const leg = new THREE.Group();
    leg.name = side < 0 ? 'leg-left' : 'leg-right';
    leg.position.set(side * 0.18, 0.70, 0);
    root.add(leg);
    const thigh=box(leg, 'trouser-leg', 0.29, 0.63, 0.32, 0, -0.31, 0, trousers);
    const knee=new THREE.Group();leg.add(knee);
    const shin=box(knee, 'trouser-cuff', 0.30, 0.07, 0.33, 0, -0.605, 0, trim);
    const foot=box(knee, 'shoe', 0.32, 0.15, 0.44, 0, -0.635, -0.035, shoe);
    knees.push({knee,thigh,shin,foot});
    legs.push(leg);
  }

  // An original travel silhouette; the camera is only shown when taking a photo.
  const outerwear=appearance?.outerwear??0;
  if(outerwear===1){
    for(const side of [-1,1])box(root,'jacket-panel',.24,.64,.045,side*.23,1.135,-.228,trim);
  }else if(outerwear===2){
    box(root,'cap-crown',.66,.095,.59,0,2.145,.015,trim);
    box(root,'cap-brim',.53,.045,.19,0,2.075,-.34,trim);
  }
  if(outerwear)box(root,'scarf',.28,.10,.26,0,1.52,-.045,trim);

  const bag=appearance?.bag??(!isNpc||style===1?1:0);
  if (bag===1) {
    box(root, 'travel-bag', .49, .53, .18, 0, 1.13, .29, trim);
    box(root, 'bag-pocket', .35, .20, .045, 0, 1.0, .40, shirt);
  }
  if(bag===2){
    box(root,'crossbody-bag',.24,.26,.11,.23,.99,-.275,trim);
    box(root,'crossbody-strap',.045,.58,.025,-.025,1.22,-.266,shirt).rotation.z=.57;
  }else if(bag===3){
    box(arms[0],'tote-bag',.20,.30,.25,0,-.86,.10,trim);
    box(arms[0],'tote-handle',.075,.13,.16,0,-.665,.09,shirt);
  }
  const cameraProp = new THREE.Group(); cameraProp.name = 'travel-camera';
  cameraProp.position.set(0, -.55, -.17); arms[0].add(cameraProp);
  const cameraParts = [
    box(cameraProp, 'camera-body', .31, .21, .12, 0, 0, 0, shoe),
    box(cameraProp, 'camera-lens', .12, .12, .08, 0, 0, -.09, ink),
    box(cameraProp, 'camera-glass', .075, .075, .012, 0, 0, -.137, trim),
  ];
  for (const part of cameraParts) part.userData.renderEnabled = false;
  cameraProp.visible = false;
  const umbrella=new THREE.Group(),glow=new THREE.Group();
  const umbrellaParts=[];
  let glowPart;
  if(isNpc){
    umbrella.name='umbrella';glow.name='hand-glow';
    root.add(umbrella,glow);
    const canopy=material(appearance?.umbrellaColor??0x335873,'cloth',surfaces);
    umbrellaParts.push(
      box(umbrella,'umbrella-handle',.055,1.52,.055,0,.76,0,shoe),
      box(umbrella,'umbrella-canopy',1.48,.08,1.54,0,1.52,.22,canopy),
      box(umbrella,'umbrella-crown',1.16,.09,1.22,0,1.605,.22,canopy),
    );
    const warm=new THREE.MeshBasicMaterial({color:0xffb86b});
    warm.userData.pixelSurface='glow';
    glowPart=box(glow,'warm-light',1,1,1,0,0,0,warm);
  }
  const grip=new THREE.Vector3();
  function placeProp(group,arm,open,x){
    group.visible=open;
    if(open){
      grip.set(0,-.72,-.012).applyEuler(arm.rotation).add(arm.position);
      group.position.copy(grip);group.scale.setScalar(1);
    }else{
      group.position.set(x,.82,0);group.scale.setScalar(.04);
    }
  }
  root.scale.setScalar(PERSON_SCALE);
  let wasCycling=false;
  function pose({mode='idle',steer=0,phase=0,speed=0,run=false,dt=0,polish=false,idlePhase=phase,umbrellaOpen=false,handGlow=false,lantern=false}={}) {
    const cycling=mode==='bike';
    const jumping=mode==='jump';
    const blend=dt>0&&!(wasCycling&&!cycling)?1-Math.exp(-18*dt):1;
    wasCycling=cycling;
    const walking=mode==='walk', photographing=mode==='photo'||mode==='selfie'||mode==='camera'||mode==='group-photo';
    const open=isNpc&&umbrellaOpen&&!photographing&&mode!=='stand'&&mode!=='wave';
    const lit=isNpc&&appearance?.nightGlow&&handGlow&&!photographing&&mode!=='stand'&&mode!=='wave';
    const swing=walking?Math.sin(phase)*(run?.55:.36):0;
    for(let i=0;i<2;i++) {
      const wave=(mode==='selfie'||mode==='wave'||mode==='group-photo')&&i===1;
      const shoulder=polish&&walking&&run?Math.sin(phase)*.04:0;
      const idleSway=polish&&mode==='idle'?Math.sin(idlePhase)*.025:0;
      const ax=cycling?.68:jumping?(i?.45:1.20):photographing&&i===0?1.08:open&&i===1?.48:lit&&i===0?.31:
        (i?-1:1)*(swing+shoulder+idleSway);
      const az=cycling?(i?-.13:.13):jumping?(i?.20:-.20):wave?2.35+Math.sin(phase*2)*.10:0;
      const gripBlend=(open&&i===1||lit&&i===0)?1:blend;
      arms[i].rotation.x+=(ax-arms[i].rotation.x)*gripBlend;
      arms[i].rotation.z+=(az-arms[i].rotation.z)*gripBlend;
      arms[i].rotation.y=cycling?steer*.65:0;
      legs[i].position.y=cycling?.94+.13*Math.sin(phase+i*Math.PI):.70;
      legs[i].position.z=cycling?.09:0;
      legs[i].rotation.x+=((cycling?.19+.25*Math.cos(phase+i*Math.PI):jumping?(i?.46:.82):walking?swing*(i?1:-1):0)-legs[i].rotation.x)*blend;
      const {knee,thigh,shin,foot}=knees[i];
      knee.position.y=jumping?-.31:0;
      knee.rotation.x=jumping?(i?-.99:-1.27):0;
      thigh.position.y=jumping?-.155:-.31;
      thigh.scale.y=jumping?.33/.63:1;
      shin.position.y=jumping?-.145:-.605;
      shin.scale.y=jumping?.30/.07:1;
      shin.material=jumping?trousers:trim;
      foot.position.y=jumping?-.325:-.635;
    }
    cameraProp.visible=photographing;
    cameraProp.rotation.x=-arms[0].rotation.x;
    for(const part of cameraParts)part.userData.renderEnabled=photographing;
    if(isNpc){
      placeProp(umbrella,arms[1],open,.38);
      placeProp(glow,arms[0],Boolean(lit),-.38);
      for(const part of umbrellaParts)part.userData.renderEnabled=open;
      glowPart.userData.renderEnabled=Boolean(lit);
      glowPart.scale.set(lantern?.13:.12,lantern?.15:.17,lantern?.13:.02);
    }
    root.userData.pose=mode;root.userData.speed=speed;
  }
  if(isNpc)pose();
  return { root, arms, legs, pose };
}
