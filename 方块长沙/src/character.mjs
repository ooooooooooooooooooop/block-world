import * as THREE from 'three';
import {createPixelPalette,boxSurfaceUV} from './pixel-surfaces.mjs';
import {PLAYER_APPEARANCE_OPTIONS, normalizePlayerAppearance} from './player-appearance.mjs';
import {vehicleProfile} from './scooter-contract.mjs';
import {applyScooterPose, scooterSteer} from './scooter-model.mjs';

export const CHARACTER_PART_BUDGET = 48;
export const CHARACTER_SURFACE_PART_LIMITS = {cloth:20,skin:5,flat:7,hair:7,leather:4,glow:1};
// Metres from the standing shoe soles. Character and bicycle both face -Z.
export const CHARACTER_BODY = Object.freeze({
  crownY:1.74, headHeight:.26, eyeY:1.611, hipY:.84, shoulderY:1.42,
  shoulderX:.189, sleeveWidth:.104, shoeLength:.255,
});
// Contact surfaces of the current bike model. The pedal is a fixed crossbar.
export const CHARACTER_BIKE_CONTACTS = Object.freeze({
  saddle:Object.freeze([0,.9025,.18]),
  gripX:.275, gripY:1.03, gripZ:.07, steeringPivotZ:-.5,
  pedalX:.126, pedalY:.4475, pedalTravelZ:.028,
});
const scooterContacts = vehicleProfile('scooter').contacts;
export const CHARACTER_SCOOTER_CONTACTS = Object.freeze({
  saddle: scooterContacts.saddle,
  grip: scooterContacts.grip,
  footboard: scooterContacts.foot,
  steeringPivotZ: scooterContacts.frontWheel[2],
});
const THIGH=.385, SHIN=.365, ANKLE_Y=.09;
const UPPER_ARM=.265, LOWER_ARM=.225, HAND_REACH=.08;
const PELVIS_HEIGHT=.12;
const HEAD_CENTER=CHARACTER_BODY.crownY-CHARACTER_BODY.headHeight/2;
const DOWN=new THREE.Vector3(0,-1,0), X_AXIS=new THREE.Vector3(1,0,0);

// The end joint is placed using two fixed-length segments and a bend direction.
function limbSolver(firstLength,secondLength,bendZ) {
  const direction=new THREE.Vector3(), bend=new THREE.Vector3(), end=new THREE.Vector3();
  const lowerRotation=new THREE.Quaternion();
  return (upper,lower,target)=>{
    direction.copy(target).sub(upper.position);
    const distance=Math.max(1e-6,Math.min(direction.length(),firstLength+secondLength));
    direction.normalize();
    const along=(firstLength**2-secondLength**2+distance**2)/(2*distance);
    bend.set(0,0,bendZ).addScaledVector(direction,-direction.z*bendZ).normalize();
    bend.multiplyScalar(Math.sqrt(Math.max(0,firstLength**2-along**2))).addScaledVector(direction,along);
    end.copy(direction).multiplyScalar(distance).sub(bend).normalize();
    upper.quaternion.setFromUnitVectors(DOWN,bend.normalize());
    lowerRotation.setFromUnitVectors(DOWN,end);
    lower.quaternion.copy(upper.quaternion).invert().multiply(lowerRotation);
    return lowerRotation;
  };
}

const {skinTone:SKINS, hairColor:HAIR, shirtColor:PLAYER_SHIRTS} = PLAYER_APPEARANCE_OPTIONS;
const TROUSERS = [0x35475b, 0x4c4d48, 0x53644e, 0x333138, 0x7a6755, 0x62576b, 0x526771, 0x272f37];
const EYE_WHITE = 0xf4ead8;
const EYE_INK = 0x28292b;
const SHOE = 0x24272a;

const EYE_SHAPES = [
  {white:[1,1],pupil:[1,1]},
  {white:[1.35,.65],pupil:[1.22,.63]},
  {white:[.9,1.32],pupil:[.86,1.26]},
];
const EYE_SPACING = [.046,.038,.055];
const MOUTH_SHAPES = [[1,1,1.534],[1.54,.75,1.539],[.66,2.3,1.53]];

function setShirtTrim(trimColor, shirtColor) {
  const darkShirt = shirtColor.getHSL({}).l < 0.42;
  trimColor.copy(shirtColor).lerp(new THREE.Color(darkShirt ? 0xffffff : 0x20242a), darkShirt ? 0.52 : 0.34);
}

function material(color,kind,surfaces) {
  const m=new THREE.MeshLambertMaterial({color,map:kind?surfaces.texture(kind):null});
  m.userData.pixelSurface=kind||'flat';return m;
}

function box(parent, name, width, height, depth, x, y, z, mat) {
  const geometry=new THREE.BoxGeometry(width,height,depth);
  if(mat.map)boxSurfaceUV(geometry,mat.map.userData.repeatMetres);
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

const STREET_PROPS = {
  'tofu-cup': [[.23,.22,.23,0,0,0,0xb66b43],[.27,.06,.27,0,.10,0,0xe3b482],
    [.10,.08,.10,-.045,.15,.03,0x392521],[.11,.09,.11,.055,.15,-.04,0x4a3024]],
  'noodle-bowl': [[.30,.12,.30,0,0,0,0x2f827f],[.38,.08,.38,0,.08,0,0xe6dbb6],
    [.30,.025,.30,0,.13,0,0xc48143],[.23,.025,.045,0,.15,-.035,0xf6df9d],
    [.18,.025,.045,-.03,.15,.045,0xf6df9d]],
  'fish-trophy': [[.38,.17,.12,0,0,0,0x8eb8b2],[.10,.10,.09,.20,0,0,0x83a6a4],
    [.07,.21,.055,.27,0,0,0x65928d],[.04,.04,.13,-.135,.035,0,0x22272b]],
  'red-crayfish': [[.13,.10,.31,0,0,0,0xa33b25],[.10,.09,.12,-.11,.02,-.16,0xe35839],
    [.10,.09,.12,.11,.02,-.16,0xe35839]],
  'sandy-slipper': [[.17,.05,.36,0,0,0,0xb4956b],[.18,.065,.08,0,.05,-.07,0x4d8c8a]],
  'torn-ferry-ticket': [[.24,.025,.14,0,0,0,0xe3cd9e],[.18,.027,.025,0,0,.034,0x8d4843]],
  'glowing-breeze-bottle': [[.14,.22,.14,0,0,0,0x66c9b5],[.08,.06,.08,0,.13,0,0xd6b369]],
  'tea-cup': [[.18,.24,.18,0,0,0,0x4d9d87],[.20,.04,.20,0,.11,0,0xe0c78b]],
};
const PROP_SCALE = {'tofu-cup':.48,'noodle-bowl':.57,'tea-cup':.42,
  'fish-trophy':.68,'red-crayfish':.58,'sandy-slipper':.71,'torn-ferry-ticket':.53,'glowing-breeze-bottle':.52};

const DEFAULT_FISH_TROPHY_COLORS = Object.freeze({
  body: 0x8eb8b2,
  mid: 0x83a6a4,
  tail: 0x65928d,
  eye: 0x22272b,
});

export const FISH_TROPHY_PALETTE = Object.freeze({
  'topmouth-culter': Object.freeze({ body: 0x9ec4c2, mid: 0x86aeb0, tail: 0x689194, eye: 0x22272b }),
  'mandarin-fish': Object.freeze({ body: 0xd0a768, mid: 0xb78b4e, tail: 0x8f6b39, eye: 0x22272b }),
  'grass-carp': Object.freeze({ body: 0x8b9c66, mid: 0x748554, tail: 0x5c6d42, eye: 0x22272b }),
  'crucian-carp': Object.freeze({ body: 0xc29e6c, mid: 0xa68352, tail: 0x85663d, eye: 0x22272b }),
  'common-carp': Object.freeze({ body: 0xd99e42, mid: 0xbe812d, tail: 0x996120, eye: 0x22272b }),
  'silver-carp': Object.freeze({ body: 0xc4d4da, mid: 0xa5bac2, tail: 0x849ca6, eye: 0x22272b }),
  'bighead-carp': Object.freeze({ body: 0x8a7d6d, mid: 0x726556, tail: 0x584d41, eye: 0x22272b }),
  'catfish': Object.freeze({ body: 0x4f585e, mid: 0x3d454a, tail: 0x2e353a, eye: 0x1e2328 }),
});

const FISH_TROPHY_ALIASES = Object.freeze({
  'silver-culter': 'topmouth-culter',
  'spotted-mandarin-fish': 'mandarin-fish',
  'olive-grass-carp': 'grass-carp',
  'bronze-crucian-carp': 'crucian-carp',
  'golden-crucian-carp': 'crucian-carp',
  'gold-common-carp': 'common-carp',
  'pearl-silver-carp': 'silver-carp',
  'pale-silver-carp': 'silver-carp',
  'mottled-bighead-carp': 'bighead-carp',
  'dark-amur-catfish': 'catfish',
  'amur-catfish': 'catfish',
});

function resolveFishSpeciesKey(candidate) {
  if (typeof candidate !== 'string' || !candidate) return null;
  if (Object.hasOwn(FISH_TROPHY_PALETTE, candidate)) return candidate;
  if (Object.hasOwn(FISH_TROPHY_ALIASES, candidate)) return FISH_TROPHY_ALIASES[candidate];
  return null;
}

export function resolveFishWeightScale(weightG, lengthCm) {
  const w = Number(weightG);
  if (Number.isFinite(w) && w > 0) {
    return Math.max(0.72, Math.min(1.48, Math.pow(w / 600, 0.25)));
  }
  const len = Number(lengthCm);
  if (Number.isFinite(len) && len > 0) {
    return Math.max(0.72, Math.min(1.48, len / 38));
  }
  return 1;
}

export function resolveFishTrophyVisual(visual, options = {}) {
  const obj = visual && typeof visual === 'object' ? visual : null;
  const rawVisual = obj ? (obj.heldVisual ?? obj.visual ?? obj.fishId ?? obj.speciesId ?? obj.id ?? null) : visual;
  const meta = obj ? { ...obj, ...(options && typeof options === 'object' ? options : {}) } : (options && typeof options === 'object' ? options : {});
  if (!rawVisual && !meta.fishId && !meta.speciesId) return null;
  const visualName = typeof rawVisual === 'string' ? rawVisual : null;
  if (visualName && visualName !== 'fish-trophy' && Object.hasOwn(STREET_PROPS, visualName)) {
    return {
      propKey: visualName,
      visualLabel: visualName,
      isFish: false,
      speciesId: null,
      colors: null,
      weightScale: 1,
      signature: visualName,
    };
  }
  const speciesId = resolveFishSpeciesKey(meta.fishId)
    ?? resolveFishSpeciesKey(meta.speciesId)
    ?? resolveFishSpeciesKey(meta.id)
    ?? resolveFishSpeciesKey(visualName);
  const colors = speciesId ? FISH_TROPHY_PALETTE[speciesId] : DEFAULT_FISH_TROPHY_COLORS;
  const weightScale = resolveFishWeightScale(meta.weightG, meta.lengthCm);
  const visualLabel = visualName || speciesId || 'fish-trophy';
  return {
    propKey: 'fish-trophy',
    visualLabel,
    isFish: true,
    speciesId,
    colors,
    weightScale,
    signature: `fish-trophy:${speciesId ?? 'default'}:${weightScale.toFixed(4)}`,
  };
}

export function setStreetProp(mount, visual, options) {
  const resolved = resolveFishTrophyVisual(visual, options);
  const nextSignature = resolved ? resolved.signature : null;
  if (mount.userData.propSignature === nextSignature && mount.userData.visual === (resolved?.visualLabel ?? null)) return;
  for (const part of [...mount.children]) {
    part.geometry.dispose();
    part.material.dispose();
    mount.remove(part);
  }
  mount.userData.visual = resolved?.visualLabel ?? null;
  mount.userData.propSignature = nextSignature;
  mount.userData.fishTrophy = resolved?.isFish
    ? { speciesId: resolved.speciesId, weightScale: resolved.weightScale, colors: resolved.colors }
    : null;
  if (!resolved) return;
  const key = resolved.propKey;
  const scale = PROP_SCALE[key] * resolved.weightScale;
  const parts = STREET_PROPS[key];
  const base = Math.min(...parts.map(([,h,,,y])=>y-h/2));
  const fishSlots = resolved.isFish ? [resolved.colors.body, resolved.colors.mid, resolved.colors.tail, resolved.colors.eye] : null;
  for (let i = 0; i < parts.length; i += 1) {
    const [w,h,d,x,y,z,color] = parts[i];
    const partColor = fishSlots ? (fishSlots[i] ?? color) : color;
    const mat = new THREE.MeshLambertMaterial({color: partColor});
    const part = box(mount, resolved.visualLabel, w*scale,h*scale,d*scale,x*scale,(y-base)*scale,z*scale,mat);
    part.castShadow = false;
  }
}

function addHair(root, style, mat) {
  const hairBox = (name,w,h,d,x,y,z) => box(root,name,w,h,d,x,HEAD_CENTER+y,z,mat);
  hairBox('hair-cap',.173,.063,.19,0,.118,.004);
  if (style === 0) {
    hairBox('hair-fringe',.121,.040,.026,-.012,.084,-.092);
    for (const side of [-1, 1]) {
      hairBox('hair-temple',.027,.093,.16,side*.076,.052,.009);
    }
  } else if (style === 1) {
    hairBox('hair-fringe',.136,.040,.032,.015,.084,-.09);
    hairBox('hair-back',.169,.139,.038,0,.035,.087);
    for (const side of [-1, 1]) {
      hairBox('hair-long-side',.031,.146,.15,side*.081,.024,.017);
    }
    hairBox('hair-tie',.042,.04,.049,.015,.01,.112);
    hairBox('hair-tail',.066,.142,.066,.015,-.066,.119);
  } else if (style === 2) {
    hairBox('hair-swept-fringe',.126,.049,.034,-.024,.088,-.091);
    hairBox('hair-swept-lock',.051,.061,.039,.060,.067,-.089);
    hairBox('hair-side-part',.068,.04,.162,.045,.153,.004);
    hairBox('hair-back',.164,.096,.039,0,.035,.087);
    for (const side of [-1, 1]) {
      hairBox('hair-temple',.028,.086,.158,side*.077,.059,.01);
    }
  } else if (style === 3) {
    hairBox('hair-crop',.163,.055,.169,0,.063,.019);
    hairBox('hair-crop-fringe',.100,.025,.029,.025,.092,-.089);
  } else if (style === 4) {
    hairBox('hair-bun',.087,.087,.084,0,.117,.093);
    hairBox('hair-bun-fringe',.145,.037,.029,0,.086,-.091);
    hairBox('hair-bun-back',.162,.092,.039,0,.046,.089);
  } else {
    for(const side of [-1,1]){
      hairBox('hair-bob-side',.033,.145,.153,side*.076,.031,.013);
      hairBox('hair-bob-tip',.041,.055,.128,side*.078,-.052,.032);
    }
    hairBox('hair-bob-back',.169,.14,.037,0,.022,.09);
  }
}

/** Create an original block-style person with feet on y=0 and face toward -Z. */
export function makeBlockPerson(isNpc = false, color = 0x4d88b2, variant = 0, options = {}) {
  if(typeof isNpc==='object'&&isNpc!==null){
    options=isNpc;
    ({isNpc=false,shirt:color=0x4d88b2,variant=0}=options);
  }
  const {surfaces=createPixelPalette(),appearance,playerAppearance}=options;
  const customPlayer = !isNpc && playerAppearance !== undefined
    ? normalizePlayerAppearance(playerAppearance)
    : null;
  const style = ((Math.trunc(Number(variant) || 0) % 3) + 3) % 3;
  const shirtColor = new THREE.Color(customPlayer ? PLAYER_SHIRTS[customPlayer.shirtColor] : color);
  const shirt = material(shirtColor,'cloth',surfaces);
  const skin = material(SKINS[customPlayer?.skinTone??appearance?.skin??style],'skin',surfaces);
  const trousers = material(TROUSERS[appearance?.trousers??style],'cloth',surfaces);
  const hair = material(HAIR[customPlayer?.hairColor??appearance?.hair??style],'hair',surfaces);
  const trim = material(shirtColor,'cloth',surfaces);
  setShirtTrim(trim.color, shirtColor);
  const eyeWhite = material(EYE_WHITE,null,surfaces);
  const ink = material(EYE_INK,null,surfaces);
  const shoe = material(SHOE,'leather',surfaces);
  const root = new THREE.Group();
  root.name = isNpc ? 'block-person-npc' : 'block-person-player';
  const rig = new THREE.Group(), torso = new THREE.Group(), headFrame = new THREE.Group();
  root.add(rig);
  rig.add(torso);
  torso.add(headFrame);
  const {hipY,shoulderY,shoulderX,sleeveWidth,headHeight,eyeY}=CHARACTER_BODY;
  box(torso, 'shirt-body', .374,.548,.231,0,1.153,0,shirt);
  box(torso, 'neck', .103,.096,.104,0,1.452,0,skin);
  box(torso, 'shirt-collar', .171,.05,.235,0,1.407,-.002,trim);
  box(torso, 'shirt-button', .014,.014,.009,0,1.225,-.129,eyeWhite);
  box(torso, 'shirt-pocket', .082,.086,.012,-.105,1.28,-.119,trim);
  const pelvis = box(rig,'pelvis',.289,PELVIS_HEIGHT,.207,0,hipY,0,trousers);

  box(headFrame, 'head', .165,headHeight,.181,0,HEAD_CENTER,0,skin);
  const eyes = [];
  for (const side of [-1, 1]) {
    const white = box(headFrame, 'eye-white', .024,.017,.006,side*EYE_SPACING[0],eyeY,-.092,eyeWhite);
    const pupil = box(headFrame, 'eye-pupil', .011,.013,.004,side*EYE_SPACING[0],eyeY,-.096,ink);
    eyes.push({side, white, pupil});
  }
  box(headFrame, 'nose', .028,.037,.033,0,1.575,-.099,skin);
  const mouth = box(headFrame, 'mouth', .039,.009,.006,0,MOUTH_SHAPES[0][2],-.092,ink);
  let hairStyle = customPlayer?.hairStyle??appearance?.style??style;
  addHair(headFrame, hairStyle, hair);

  function applyFace({eyeShape, eyeSpacing, mouthShape}) {
    const shape = EYE_SHAPES[eyeShape];
    for (const {side, white, pupil} of eyes) {
      white.scale.set(...shape.white,1);
      pupil.scale.set(...shape.pupil,1);
      white.position.x=pupil.position.x=side*EYE_SPACING[eyeSpacing];
    }
    const [width,height,y] = MOUTH_SHAPES[mouthShape];
    mouth.scale.set(width,height,1);
    mouth.position.y=y;
  }
  if (customPlayer) applyFace(customPlayer);

  let currentPlayer = customPlayer;
  function setPlayerAppearance(value) {
    const next = normalizePlayerAppearance(value);
    if (currentPlayer && Object.keys(next).every(field => next[field] === currentPlayer[field])) return false;
    applyFace(next);
    skin.color.setHex(SKINS[next.skinTone]);
    hair.color.setHex(HAIR[next.hairColor]);
    shirt.color.setHex(PLAYER_SHIRTS[next.shirtColor]);
    setShirtTrim(trim.color, shirt.color);
    if (hairStyle !== next.hairStyle) {
      for (const mesh of headFrame.children.filter(child => child.material === hair)) {
        headFrame.remove(mesh);
        mesh.geometry.dispose();
      }
      hairStyle = next.hairStyle;
      addHair(headFrame, hairStyle, hair);
    }
    currentPlayer = next;
    return true;
  }

  const arms = [];
  const legs = [];
  const knees = [];
  const elbows = [];
  const palms = [];
  const soles = [];
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.name = side < 0 ? 'arm-left' : 'arm-right';
    arm.position.set(side*shoulderX,shoulderY,0);
    rig.add(arm);
    box(arm,'sleeve',sleeveWidth,.289,.137,0,-.126,0,shirt);
    const elbow=new THREE.Group(), palm=new THREE.Group();
    elbow.position.y=-UPPER_ARM;
    arm.add(elbow);
    box(elbow,'sleeve-cuff',.085,.24,.105,0,-.105,0,shirt);
    palm.position.y=-LOWER_ARM-HAND_REACH;
    elbow.add(palm);
    box(palm,'hand',.074,.099,.068,0,.026,0,skin);
    elbows.push(elbow);
    palms.push(palm);
    arms.push(arm);

    const leg = new THREE.Group();
    leg.name = side < 0 ? 'leg-left' : 'leg-right';
    leg.position.set(side*.087,hipY,0);
    rig.add(leg);
    box(leg,'trouser-leg',.143,.424,.164,0,-.183,0,trousers);
    const knee=new THREE.Group(), foot=new THREE.Group();
    knee.position.y=-THIGH;
    leg.add(knee);
    box(knee,'trouser-cuff',.113,.384,.122,0,-.171,0,trousers);
    foot.position.y=-SHIN;
    knee.add(foot);
    box(foot,'shoe',.125,.084,CHARACTER_BODY.shoeLength,0,.042-ANKLE_Y,-.058,shoe);
    const sole = new THREE.Object3D();
    sole.position.set(0,-ANKLE_Y,-.058);
    foot.add(sole);
    soles.push(sole);
    knees.push({knee,foot});
    legs.push(leg);
  }

  // An original travel silhouette; the camera is only shown when taking a photo.
  const outerwear=appearance?.outerwear??0;
  const capParts=[];
  if(outerwear===1){
    for(const side of [-1,1])box(torso,'jacket-panel',.097,.50,.025,side*.126,1.149,-.122,trim);
  }else if(outerwear===2){
    capParts.push(box(headFrame,'cap-crown',.203,.056,.205,0,1.759,.003,trim),
      box(headFrame,'cap-brim',.18,.023,.085,0,1.742,-.124,trim));
  }
  if(outerwear)box(torso,'scarf',.147,.061,.155,0,1.437,-.029,trim);

  const bag=appearance?.bag??(!isNpc||style===1?1:0);
  if (bag===1) {
    box(torso,'travel-bag',.264,.371,.118,0,1.19,.167,trim);
    box(torso,'bag-pocket',.205,.142,.030,0,1.109,.231,shirt);
  }
  if(bag===2){
    box(torso,'crossbody-bag',.164,.174,.064,.145,1.013,-.141,trim);
    box(torso,'crossbody-strap',.022,.385,.013,.033,1.212,-.133,shirt).rotation.z=.57;
  }else if(bag===3){
    box(palms[0],'tote-bag',.129,.243,.187,0,-.204,.012,trim);
    box(palms[0],'tote-handle',.044,.106,.083,0,-.051,.002,shirt);
  }
  const cameraProp = new THREE.Group(); cameraProp.name = 'travel-camera';
  cameraProp.position.set(0,.042,-.042); palms[0].add(cameraProp);
  const cameraParts = [
    box(cameraProp,'camera-body',.127,.080,.047,0,0,0,shoe),
    box(cameraProp,'camera-lens',.048,.048,.040,0,0,-.036,ink),
    box(cameraProp,'camera-glass',.031,.031,.007,0,0,-.059,trim),
  ];
  for (const part of cameraParts) part.userData.renderEnabled = false;
  cameraProp.visible = false;
  const umbrella=new THREE.Group(),glow=new THREE.Group();
  const umbrellaParts=[];
  let glowPart;
  if(isNpc){
    umbrella.name='umbrella';glow.name='hand-glow';
    rig.add(umbrella,glow);
    const canopy=material(appearance?.umbrellaColor??0x335873,'cloth',surfaces);
    umbrellaParts.push(
      box(umbrella,'umbrella-handle',.022,1.01,.022,0,.48,0,shoe),
      box(umbrella,'umbrella-canopy',1.06,.045,1.08,-.12,.983,.11,canopy),
      box(umbrella,'umbrella-crown',.82,.061,.85,-.12,1.03,.11,canopy),
    );
    const warm=new THREE.MeshBasicMaterial({color:0xffb86b});
    warm.userData.pixelSurface='glow';
    glowPart=box(glow,'warm-light',1,1,1,0,0,0,warm);
  }
  const grip=new THREE.Vector3();
  const streetHand = isNpc?null:new THREE.Group();
  if (streetHand) {
    streetHand.name = 'street-life-hand';
    streetHand.position.set(0,.02,-.043);
    palms[1].add(streetHand);
  }
  const toyMounts = {};
  if (!isNpc) {
    for (const [slot, parent, y, z] of [
      ['head', headFrame, CHARACTER_BODY.crownY, 0],
      ['wrist', palms[1], .028, 0],
      ['hand', palms[1], .02, -.043],
    ]) {
      const mount = new THREE.Group();
      mount.name = `street-toy-${slot}`;
      mount.position.set(0,y,z);
      parent.add(mount);
      toyMounts[slot]=mount;
    }
  }
  function placeProp(group,index,open){
    group.visible=open;
    if(open){
      const arm=arms[index], elbow=elbows[index];
      grip.copy(palms[index].position).applyQuaternion(elbow.quaternion).add(elbow.position);
      grip.applyQuaternion(arm.quaternion).add(arm.position);
      group.position.copy(grip);group.scale.setScalar(1);
    }else{
      group.position.set(index?shoulderX:-shoulderX,.87,0);group.scale.setScalar(.04);
    }
  }
  let wasCycling=false;
  const solveArm=limbSolver(UPPER_ARM,LOWER_ARM+HAND_REACH,1);
  const solveLeg=limbSolver(THIGH,SHIN,-1);
  const target=new THREE.Vector3();
  const {saddle,gripX,gripY,gripZ,steeringPivotZ,pedalX,pedalY,pedalTravelZ}=CHARACTER_BIKE_CONTACTS;
  const seatContact=new THREE.Object3D();
  seatContact.position.y=-PELVIS_HEIGHT/2;
  pelvis.add(seatContact);
  function pose({mode='idle',steer=0,phase=0,speed=0,run=false,dt=0,polish=false,idlePhase=phase,
    umbrellaOpen=false,handGlow=false,lantern=false,bikePitch=0,bikeLean=0,
    pitch=bikePitch,lean=bikeLean,trick=null}={}) {
    const scooter=mode==='scooter', cycling=mode==='bike'||scooter;
    const jumping=mode==='jump';
    const seated=mode==='seated', carrying=Boolean(streetHand?.userData.visual)&&!cycling;
    const toy=cycling?null:root.userData.streetToyPose;
    const toyHand=!cycling&&root.userData.streetToyHand;
    if(streetHand)streetHand.visible=carrying&&!toyHand;
    const blend=dt>0&&!(wasCycling&&!cycling)?1-Math.exp(-18*dt):1;
    wasCycling=cycling;
    const trickLift=trick?Math.sin(trick.progress*Math.PI):0;
    if(scooter){
      steer=scooterSteer(steer);
      applyScooterPose(rig,{steer,pitch,lean});
    }else{
      rig.rotation.set(cycling?bikePitch:0,trick?.action==='spin'?2*Math.PI*trick.progress:0,cycling?bikeLean:0);
      rig.position.set(trick?.action==='step-left'?-.18*trickLift:trick?.action==='step-right'?.18*trickLift:0,
        trick?.action==='hop'?.22*trickLift:0,0);
    }
    // The river bench caller sets the root .12 m below its ground reference.
    const seat=scooter?CHARACTER_SCOOTER_CONTACTS.saddle:saddle;
    const pelvisY=cycling?seat[1]+PELVIS_HEIGHT/2:seated?.60:hipY;
    pelvis.position.set(0,pelvisY,cycling?seat[2]:0);
    torso.rotation.x=cycling?-.65:0;
    torso.position.set(0,hipY,0).applyAxisAngle(X_AXIS,torso.rotation.x).negate().add(pelvis.position);
    const neckPivotY=1.48;
    headFrame.rotation.x=cycling?.53:(toy?.kind==='nod'?Math.sin(toy.progress*Math.PI)*.52:0);
    headFrame.position.set(0,neckPivotY,0).applyAxisAngle(X_AXIS,headFrame.rotation.x).negate();
    headFrame.position.y+=neckPivotY;
    const walking=mode==='walk', photographing=mode==='photo'||mode==='selfie'||mode==='camera'||mode==='group-photo';
    const headToy=toyMounts.head?.children[0];
    const duck=headToy?.name==='street-toy-bouncing-duck-hat';
    if(duck)headToy.position.y=toy?.kind==='nod'?.15*Math.sin(toy.progress*Math.PI):walking?.062*Math.abs(Math.sin(phase)):0;
    for(const cap of capParts)cap.visible=!duck;
    const open=isNpc&&umbrellaOpen&&!photographing&&mode!=='stand'&&mode!=='wave';
    const lit=isNpc&&appearance?.nightGlow&&handGlow&&!photographing&&mode!=='stand'&&mode!=='wave';
    const swing=walking?Math.sin(phase)*(run?.55:.36):0;
    for(let i=0;i<2;i++) {
      const side=i?1:-1, arm=arms[i], leg=legs[i], elbow=elbows[i], palm=palms[i];
      const {knee,foot}=knees[i];
      arm.position.set(side*shoulderX,shoulderY,0).applyAxisAngle(X_AXIS,torso.rotation.x).add(torso.position);
      leg.position.set(side*(scooter?.146:cycling?.102:.087),pelvis.position.y,pelvis.position.z);
      if(cycling){
        const sin=Math.sin(steer),cos=Math.cos(steer);
        if(scooter){
          const {grip,steeringPivotZ:pivot}=CHARACTER_SCOOTER_CONTACTS;
          const offset=grip[2]-pivot;
          target.set(side*grip[0]*cos+offset*sin,grip[1],pivot+offset*cos-side*grip[0]*sin);
        }else{
          target.set(side*gripX*cos+gripZ*sin,gripY,steeringPivotZ+gripZ*cos-side*gripX*sin);
        }
        palm.quaternion.copy(solveArm(arm,elbow,target)).invert();
        palm.rotateY(steer);
        if(scooter){
          const [x,y,z]=CHARACTER_SCOOTER_CONTACTS.footboard;
          target.set(side*x,y+ANKLE_Y,z+.058);
        }else{
          target.set(side*pedalX,pedalY+ANKLE_Y,.058-side*pedalTravelZ*Math.cos(phase));
        }
        foot.quaternion.copy(solveLeg(leg,knee,target)).invert();
        continue;
      }
      const gesture=i===1&&!photographing?toy?.kind:null;
      const wave=((mode==='selfie'||mode==='wave'||mode==='group-photo')&&!carrying||gesture==='wave')&&i===1;
      const shoulder=polish&&walking&&run?Math.sin(phase)*.04:0;
      const idleSway=polish&&mode==='idle'?Math.sin(idlePhase)*.025:0;
      const raise=gesture==='sip'||gesture==='blow'||gesture==='horn';
      const clap=trick?.action==='clap';
      const ax=clap?1.32:raise?1.48:gesture==='gift'?1.57:(carrying||toyHand)&&i===1?(photographing?1.08:.66):jumping?(i?.45:1.20):photographing&&i===0?.83:open&&i===1?.48:lit&&i===0?.31:
        (i?-1:1)*(swing+shoulder+idleSway);
      const az=clap?-side*.52*trickLift:jumping?(i?.20:-.20):wave?2.35+Math.sin(phase*2)*.10:0;
      const gripBlend=(open&&i===1||lit&&i===0)?1:blend;
      arm.rotation.x+=(ax-arm.rotation.x)*gripBlend;
      arm.rotation.z+=(az-arm.rotation.z)*gripBlend;
      arm.rotation.y=0;
      const bentArm=(carrying||toyHand)&&i===1||photographing&&i===0;
      elbow.rotation.set(raise?1.2:gesture==='gift'?0:bentArm?.65:0,0,0);
      palm.rotation.set(0,0,0);
      leg.rotation.x+=((seated?Math.PI/2:jumping?(i?.46:.82):walking?swing*.55*(i?1:-1):0)-leg.rotation.x)*blend;
      leg.rotation.y=leg.rotation.z=0;
      knee.rotation.x=seated?-Math.PI/2:jumping?(i?-.99:-1.27):0;
      knee.rotation.y=knee.rotation.z=0;
      foot.rotation.set(0,0,0);
    }
    if(streetHand)streetHand.rotation.x=cycling?0:-arms[1].rotation.x-elbows[1].rotation.x;
    if(toyMounts.hand)toyMounts.hand.rotation.x=streetHand.rotation.x;
    cameraProp.visible=photographing;
    cameraProp.rotation.x=cycling?0:-arms[0].rotation.x-elbows[0].rotation.x;
    for(const part of cameraParts)part.userData.renderEnabled=photographing;
    if(isNpc){
      placeProp(umbrella,1,open);
      placeProp(glow,0,Boolean(lit));
      for(const part of umbrellaParts)part.userData.renderEnabled=open;
      glowPart.userData.renderEnabled=Boolean(lit);
      glowPart.scale.set(lantern?.13:.12,lantern?.15:.17,lantern?.13:.02);
    }
    root.userData.pose=mode;root.userData.speed=speed;
  }
  // Standing heights are stable across pose changes. Contact points follow the
  // active rig and are returned in world space, including the caller's transform.
  function getBodyAnchors() {
    let topY=CHARACTER_BODY.crownY;
    for(const mesh of headFrame.children){
      if(mesh.material===hair)topY=Math.max(topY,mesh.position.y+mesh.geometry.parameters.height/2);
    }
    return {eyeY,crownY:CHARACTER_BODY.crownY,topY};
  }
  function getContactPoints() {
    const worldPoint=node=>node.getWorldPosition(new THREE.Vector3());
    return {hands:palms.map(worldPoint),feet:soles.map(worldPoint),seat:worldPoint(seatContact)};
  }
  pose();
  return {root,arms,legs,pose,getBodyAnchors,getContactPoints,
    setStreetProp:(visual,options)=>{if(streetHand)setStreetProp(streetHand,visual,options);}, ...(!isNpc && {setPlayerAppearance})};
}
