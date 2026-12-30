import * as THREE from 'three';
import {createPixelPalette,boxSurfaceUV} from './pixel-surfaces.mjs';
import {PLAYER_APPEARANCE_OPTIONS, normalizePlayerAppearance} from './player-appearance.mjs';
import {vehicleProfile} from './scooter-contract.mjs';
import {applyScooterPose, scooterSteer} from './scooter-model.mjs';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {peopleVisual, npcStreetAccessory} from './shared-people-visuals.mjs';
import {resolveBodyMetrics} from './character-freedom.mjs';
import {createCharacterDecal} from './character-decal.mjs';
import {groundGait, WALK_SPEED, MOVE_SPEED, RUN_SPEED} from './motion.mjs';
import {
  FOOD_HAND_PRIORITY,
  isFoodVisual,
  disposeObject3D,
  buildFoodMainProp,
  buildFoodOffHandProp,
  createFoodActionController,
} from './character-food-props.mjs';

export {FOOD_HAND_PRIORITY};

export const CHARACTER_PART_BUDGET = 48;
export const CHARACTER_SURFACE_PART_LIMITS = Object.freeze({cloth:20,skin:7,flat:7,hair:7,leather:4,glow:1});
// Authored geometry uses the original metre coordinates. Camera consumers
// that do not yet have a rig use the standing eye of the current default body.
export const CHARACTER_REFERENCE_EYE_Y = 1.611;
export const CHARACTER_BODY = Object.freeze({
  crownY:1.74, headHeight:.26, eyeY:resolveBodyMetrics().eyeY, hipY:.84, shoulderY:1.42,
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
    const requested=direction.length();
    const minimum=Math.abs(firstLength-secondLength)+.00001;
    const maximum=firstLength+secondLength-.00001;
    const compensation=requested>maximum?requested/maximum:requested<minimum?Math.max(requested,1e-6)/minimum:1;
    const a=firstLength*compensation, b=secondLength*compensation;
    lower.position.y=-a;
    lower.userData.rideCompensation=compensation;
    const distance=Math.max(1e-6,requested);
    direction.normalize();
    const along=(a*a-b*b+distance*distance)/(2*distance);
    bend.set(0,0,bendZ).addScaledVector(direction,-direction.z*bendZ).normalize();
    bend.multiplyScalar(Math.sqrt(Math.max(0,a*a-along**2))).addScaledVector(direction,along);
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

export const EXPRESSION_TRANSFORMS = Object.freeze({
  eyes: Object.freeze({
    neutral: Object.freeze({ whiteScale: [1, 1, 1], pupilScale: [1, 1, 1], whiteOffset: [0, 0, 0], pupilOffset: [0, 0, 0], rotZ: 0, swapInk: false, pupilHidden: false, winkSide: 0, pupilColor: null }),
    blink: Object.freeze({ whiteScale: [1, 0.18, 1], pupilScale: [1, 1, 1], whiteOffset: [0, 0, 0], pupilOffset: [0, 0, 0], rotZ: 0, swapInk: false, pupilHidden: true, winkSide: 0, pupilColor: null }),
    happy: Object.freeze({ whiteScale: [1, 0.3, 1], pupilScale: [1, 1, 1], whiteOffset: [0, 0.004, 0], pupilOffset: [0, 0, 0], rotZ: 0.25, swapInk: true, pupilHidden: true, winkSide: 0, pupilColor: null }),
    wide: Object.freeze({ whiteScale: [1.35, 1.35, 1], pupilScale: [0.8, 0.8, 1], whiteOffset: [0, 0, 0], pupilOffset: [0, 0, 0], rotZ: 0, swapInk: false, pupilHidden: false, winkSide: 0, pupilColor: null }),
    wink: Object.freeze({ whiteScale: [1, 0.18, 1], pupilScale: [1, 1, 1], whiteOffset: [0, 0, 0], pupilOffset: [0, 0, 0], rotZ: 0, swapInk: false, pupilHidden: true, winkSide: 1, pupilColor: null }),
    squint: Object.freeze({ whiteScale: [1, 0.28, 1], pupilScale: [1, 1, 1], whiteOffset: [0, 0, 0], pupilOffset: [0, 0, 0], rotZ: -0.35, swapInk: true, pupilHidden: true, winkSide: 0, pupilColor: null }),
    heart: Object.freeze({ whiteScale: [1, 1, 1], pupilScale: [1.5, 1.5, 1], whiteOffset: [0, 0, 0], pupilOffset: [0, 0, 0], rotZ: 0, swapInk: false, pupilHidden: false, winkSide: 0, pupilColor: 0xe0475b }),
    determined: Object.freeze({ whiteScale: [1, 0.7, 1], pupilScale: [1, 0.85, 1], whiteOffset: [0, -0.002, 0], pupilOffset: [0, -0.001, 0], rotZ: -0.18, swapInk: false, pupilHidden: false, winkSide: 0, pupilColor: null }),
  }),
  mouth: Object.freeze({
    neutral: Object.freeze({ scale: [1, 1, 1], offset: [0, 0, 0], rotZ: 0, color: null }),
    smile: Object.freeze({ scale: [1.3, 1, 1], offset: [0, 0.003, 0], rotZ: 0, color: null }),
    grin: Object.freeze({ scale: [1.5, 2.2, 1], offset: [0, 0, 0], rotZ: 0, color: 0x8c2d38 }),
    open: Object.freeze({ scale: [1.0, 3.0, 1], offset: [0, 0, 0], rotZ: 0, color: null }),
    o: Object.freeze({ scale: [0.7, 2.4, 1], offset: [0, 0, 0], rotZ: 0, color: null }),
    smirk: Object.freeze({ scale: [1.1, 1, 1], offset: [0.008, 0, 0], rotZ: 0.18, color: null }),
    slurp: Object.freeze({ scale: [0.6, 1.6, 1.25], offset: [0, -0.004, -0.002], rotZ: 0, color: null }),
    flat: Object.freeze({ scale: [1, 0.6, 1], offset: [0, 0, 0], rotZ: 0, color: null }),
  }),
});

function setShirtTrim(trimColor, shirtColor) {
  const darkShirt = shirtColor.getHSL({}).l < 0.42;
  trimColor.copy(shirtColor).lerp(new THREE.Color(darkShirt ? 0xffffff : 0x20242a), darkShirt ? 0.52 : 0.34);
}

function applyPlayerNightRim(mat, uniforms) {
  if (!mat || !uniforms) return mat;
  mat.userData.playerNightRim = true;
  mat.customProgramCacheKey = () => 'player-night-rim-v2';
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uPlayerNightWeight = uniforms.uPlayerNightWeight;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPlayerViewNormal;\nvarying vec3 vPlayerViewDir;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvPlayerViewNormal = normalize(normalMatrix * objectNormal);\nvPlayerViewDir = -mvPosition.xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uPlayerNightWeight;\nvarying vec3 vPlayerViewNormal;\nvarying vec3 vPlayerViewDir;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
if (uPlayerNightWeight > 0.001) {
  vec3 pNorm = normalize(vPlayerViewNormal);
  vec3 pView = normalize(vPlayerViewDir);
  float pFresnel = pow(1.0 - clamp(abs(dot(pNorm, pView)), 0.0, 1.0), 2.6);
  float pSkyMix = clamp(pNorm.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 pRimTint = mix(vec3(0.98, 0.78, 0.52), vec3(0.56, 0.74, 0.96), pSkyMix);
  float pBackFill = (0.24 + 0.06 * pSkyMix) * uPlayerNightWeight;
  float pEdgeRim = pFresnel * 0.42 * uPlayerNightWeight;
  totalEmissiveRadiance += diffuseColor.rgb * pBackFill + pRimTint * pEdgeRim;
  vec3 pWorldNorm = inverseTransformDirection(pNorm, viewMatrix);
  float pTop = max(0.0, pWorldNorm.y);
  float pDown = max(0.0, -pWorldNorm.y);
  float pVertical = 1.0 - abs(pWorldNorm.y);
  float pFacing = clamp(abs(dot(pNorm, pView)), 0.0, 1.0);
  vec3 pSkyLight = vec3(0.54, 0.71, 0.96) * (0.105 * pTop);
  vec3 pStreetBounce = vec3(1.0, 0.68, 0.39) * (0.035 * pDown + 0.016 * pVertical * pFacing);
  totalEmissiveRadiance += (pSkyLight + pStreetBounce) * uPlayerNightWeight;
}`);
  };
  return mat;
}

function material(color,kind,surfaces,nightRimUniforms=null) {
  const m=new THREE.MeshLambertMaterial({color,map:kind?surfaces.texture(kind):null});
  m.userData.pixelSurface=kind||'flat';
  if(nightRimUniforms)applyPlayerNightRim(m,nightRimUniforms);
  return m;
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
  'milk-tea-bag': [[.16,.18,.11,0,0,0,0xd7b98e],[.11,.15,.11,0,.04,0,0xe8efe8],[.02,.10,.02,.015,.13,0,0x4c7c6b]],
  'folded-umbrella': [[.05,.24,.05,0,-.12,0,0x4d738a],[.026,.06,.026,0,.02,0,0x2f343a]],
};
const PROP_SCALE = {'tofu-cup':.48,'noodle-bowl':.57,'tea-cup':.42,
  'fish-trophy':.68,'red-crayfish':.58,'sandy-slipper':.71,'torn-ferry-ticket':.53,'glowing-breeze-bottle':.52,
  'milk-tea-bag':.55,'folded-umbrella':.65};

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
  'yellow-catfish': Object.freeze({ body: 0xe2b63f, mid: 0xc59a37, tail: 0x3b3526, eye: 0x22272b }),
  'black-carp': Object.freeze({ body: 0x2e3a44, mid: 0x52616d, tail: 0x7e8f9a, eye: 0x161c20 }),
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
  'golden-yellow-catfish': 'yellow-catfish',
  'ink-black-carp': 'black-carp',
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
  if (isFoodVisual(visual)) {
    mount.userData.fishTrophy = null;
    buildFoodMainProp(mount, visual, options);
    return;
  }
  const resolved = resolveFishTrophyVisual(visual, options);
  const nextSignature = resolved ? resolved.signature : null;
  if (mount.userData.propSignature === nextSignature && mount.userData.visual === (resolved?.visualLabel ?? null)) return;
  disposeObject3D(mount);
  mount.userData.visual = resolved?.visualLabel ?? null;
  mount.userData.propSignature = nextSignature;
  mount.userData.foodMeta = null;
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

function addHair(root, style, mat, recipe, isNpc) {
  const hairBox = (name,w,h,d,x,y,z) => box(root,name,w,h,d,x,HEAD_CENTER+y,z,mat);
  hairBox('hair-cap',.176,.063,.194,0,.118,.006);
  if (style === 0) {
    hairBox('hair-fringe',.130,.042,.028,-.010,.084,-.092);
    hairBox('hair-back',.180,.132,.142,0,.026,.032);
    hairBox('hair-temple',.168,.046,.044,0,-.050,.084);
  } else if (style === 1) {
    hairBox('hair-fringe',.136,.040,.032,.015,.084,-.09);
    hairBox('hair-back',.176,.166,.040,0,.018,.088);
    for (const side of [-1, 1]) {
      hairBox('hair-long-side',.031,.146,.156,side*.081,.024,.020);
    }
    hairBox('hair-tie',.042,.04,.049,.015,.01,.112);
    hairBox('hair-tail',.066,.142,.066,.015,-.066,.119);
  } else if (style === 2) {
    hairBox('hair-swept-fringe',.126,.049,.034,-.024,.088,-.091);
    hairBox('hair-swept-lock',.051,.061,.039,.060,.067,-.089);
    hairBox('hair-side-part',.068,.04,.162,.045,.153,.004);
    hairBox('hair-back',.176,.156,.040,0,.016,.088);
    for (const side of [-1, 1]) {
      hairBox('hair-temple',.030,.112,.166,side*.079,.044,.016);
    }
  } else if (style === 3) {
    hairBox('hair-crop',.178,.136,.148,0,.026,.030);
    hairBox('hair-crop-fringe',.100,.025,.032,.025,.108,-.091);
  } else if (style === 4) {
    hairBox('hair-bun',.087,.087,.084,0,.117,.093);
    hairBox('hair-bun-fringe',.145,.037,.029,0,.086,-.091);
    hairBox('hair-bun-back',.178,.150,.132,0,.022,.038);
  } else {
    for(const side of [-1,1]){
      hairBox('hair-bob-side',.033,.145,.160,side*.077,.031,.018);
      hairBox('hair-bob-tip',.041,.055,.128,side*.078,-.052,.032);
    }
    hairBox('hair-bob-back',.176,.160,.040,0,.014,.089);
  }
  if(isNpc&&root.children.filter(mesh=>mesh.material===mat).length<CHARACTER_SURFACE_PART_LIMITS.hair){
    hairBox('hair-crown-lock',.104,recipe.crown,.138,-.023,.145+recipe.crown*.26,.002);
  }
}

function playerUmbrella() {
  const pieces = [];
  const ranges = [];
  let offset=0;
  function add(geometry, x, y, z) {
    const count=geometry.attributes.position.count;
    geometry.setAttribute('color',new THREE.BufferAttribute(new Float32Array(count*3),3));
    pieces.push(geometry.translate(x,y,z));
    ranges.push({offset,count});
    offset+=count;
  }
  function rim(radius, height) {
    return new THREE.CylinderGeometry(radius*.96,radius,height,8,1,false,Math.PI/8);
  }
  add(new THREE.BoxGeometry(.024,1.03,.024),0,.49,0);
  add(rim(.57,.048),-.11,.983,.105);
  add(rim(.48,.071),-.11,1.03,.105);
  add(new THREE.BoxGeometry(.23,.028,.21),-.14,1.075,.106);
  const geometry=mergeGeometries(pieces);
  for(const part of pieces)part.dispose();
  geometry.computeBoundingBox();
  const openBounds=geometry.boundingBox, closedBounds=new THREE.Box3();
  const mesh=new THREE.Mesh(geometry,new THREE.MeshLambertMaterial({vertexColors:true}));
  mesh.name='player-umbrella';
  mesh.receiveShadow=true;
  mesh.userData.decorativeVisual=true;
  mesh.raycast=(ray,hits)=>{if(mesh.visible)THREE.Mesh.prototype.raycast.call(mesh,ray,hits);};
  let tint;
  const setOpen=(open,cast,umbrellaColor)=>{
    if(open&&tint!==umbrellaColor){
      tint=umbrellaColor;
      const canopy=new THREE.Color(tint);
      const colors=[new THREE.Color(0x353941),canopy.clone().multiplyScalar(.67),canopy,
        canopy.clone().lerp(new THREE.Color(0xf3eee2),.28)];
      const buffer=geometry.attributes.color;
      for(const [i,{offset,count}] of ranges.entries()){
        const {r,g,b}=colors[i];
        for(let j=offset;j<offset+count;j++)buffer.setXYZ(j,r,g,b);
      }
      buffer.needsUpdate=true;
    }
    mesh.visible=open;
    mesh.castShadow=open&&cast;
    mesh.userData.renderEnabled=open;
    geometry.boundingBox=open?openBounds:closedBounds;
  };
  setOpen(false,false);
  return {mesh,setOpen};
}

/** Create an original block-style person with feet on y=0 and face toward -Z. */
export function makeBlockPerson(isNpc = false, color = 0x4d88b2, variant = 0, options = {}) {
  if(typeof isNpc==='object'&&isNpc!==null){
    options=isNpc;
    ({isNpc=false,shirt:color=0x4d88b2,variant=0}=options);
  }
  const {surfaces=createPixelPalette(),appearance,playerAppearance,legacyBody=false,canvasFactory}=options;
  const legacyMetrics={
    crownY:1.74,s:1,headWidth:.165,headHeight:.26,headDepth:.181,hipY:.84,ankleY:.09,thigh:THIGH,shin:SHIN,
    chestWidth:.374,chestDepth:.231,hemY:.879,collarY:1.427,sleeveWidth:.104,sleeveDepth:.137,
    shoulderX:.189,shoulderY:1.42,pelvisWidth:.289,pelvisDepth:.207,pelvisHeight:.12,
    legWidth:.143,legDepth:.164,legX:.087,upperArm:UPPER_ARM,forearm:LOWER_ARM+HAND_REACH,palmWidth:.074,eyeY:CHARACTER_REFERENCE_EYE_Y,
  };
  let body = legacyBody ? legacyMetrics : resolveBodyMetrics(playerAppearance?.bodyMorph ?? appearance?.bodyMorph);
  const colors=appearance?.customColors??{};
  const customPlayer = !isNpc && playerAppearance !== undefined
    ? normalizePlayerAppearance(playerAppearance)
    : null;
  const recipe=peopleVisual({seed:variant});
  const style = ((Math.trunc(Number(variant) || 0) % 3) + 3) % 3;
  const nightRimUniforms = isNpc ? null : { uPlayerNightWeight: { value: 0 } };
  const shirtColor = new THREE.Color(customPlayer ? PLAYER_SHIRTS[customPlayer.shirtColor] : color);
  const shirt = material(shirtColor,'cloth',surfaces,nightRimUniforms);
  const skin = material(SKINS[customPlayer?.skinTone??appearance?.skin??style],'skin',surfaces,nightRimUniforms);
  const trousers = material(TROUSERS[appearance?.trousers??style],'cloth',surfaces,nightRimUniforms);
  const hair = material(HAIR[customPlayer?.hairColor??appearance?.hair??style],'hair',surfaces,nightRimUniforms);
  const trim = material(shirtColor,'cloth',surfaces,nightRimUniforms);
  setShirtTrim(trim.color, shirtColor);
  const eyeWhite = material(EYE_WHITE,null,surfaces,nightRimUniforms);
  const ink = material(EYE_INK,null,surfaces);
  const pupilMat = material(EYE_INK,null,surfaces);
  const mouthMat = material(EYE_INK,null,surfaces);
  const shoe = material(SHOE,'leather',surfaces,nightRimUniforms);
  const capTint=isNpc&&colors.hat&&appearance.outerwear===2?material(colors.hat,'cloth',surfaces):trim;
  const bagTint=isNpc&&colors.bag&&(appearance.bag??(style===1?1:0))?material(colors.bag,'cloth',surfaces):trim;
  if(isNpc)for(const [slot,mat] of Object.entries({skin,hair,iris:pupilMat,shirt,trim,bottoms:trousers,shoes:shoe})){
    if(colors[slot])mat.color.set(colors[slot]);
  }
  const root = new THREE.Group();
  root.name = isNpc ? 'block-person-npc' : 'block-person-player';
  const rig = new THREE.Group(), torso = new THREE.Group(), headPivot = new THREE.Group(), headFrame = new THREE.Group();
  root.add(rig);
  rig.add(torso);
  torso.add(headPivot);
  headPivot.add(headFrame);
  const decal=isNpc?null:createCharacterDecal(torso,canvasFactory);
  const {hipY,shoulderY,shoulderX,sleeveWidth,headHeight}=CHARACTER_BODY;
  const eyeY=CHARACTER_REFERENCE_EYE_Y;
  const shirtWidth=isNpc&&recipe.id==='relaxed-hoodie'?.392:.374;
  box(torso, 'shirt-body', shirtWidth,.548,.231,0,1.153,0,shirt);
  box(torso, 'neck', .103,.096,.104,0,1.452,0,skin);
  box(torso, 'shirt-collar', recipe.collar,.05,.239,0,1.407,0,trim);
  if(!isNpc){
    const shirtButton = box(torso, 'shirt-button', .014,.014,.009,0,1.225,-.129,eyeWhite);
    shirtButton.visible = false;
    shirtButton.userData.renderEnabled = false;
    box(torso, 'shirt-pocket', .072,.082,.012,-.092,1.28,-.119,trim);
  }
  const pelvis = box(rig,'pelvis',.289,PELVIS_HEIGHT,.207,0,hipY,0,trousers);

  const headSkin = skin.clone();
  headSkin.name = skin.name;
  headSkin.userData = { ...skin.userData };
  if (nightRimUniforms) applyPlayerNightRim(headSkin, nightRimUniforms);
  box(headFrame, 'head', .165,headHeight,.181,0,HEAD_CENTER,0,headSkin);
  const eyes = [];
  for (const side of [-1, 1]) {
    const white = box(headFrame, 'eye-white', .024,.017,.006,side*EYE_SPACING[0],eyeY,-.092,eyeWhite);
    const pupil = box(headFrame, 'eye-pupil', .011,.013,.004,side*EYE_SPACING[0],eyeY,-.096,pupilMat);
    eyes.push({side, white, pupil});
  }
  box(headFrame, 'nose', .028,.037,.033,0,1.575,-.099,skin);
  const mouth = box(headFrame, 'mouth', .039,.009,.006,0,MOUTH_SHAPES[0][2],-.092,mouthMat);
  let hairStyle = customPlayer?.hairStyle??appearance?.style??style;
  addHair(headFrame, hairStyle, hair,recipe,isNpc);
  if(isNpc&&appearance?.greyTemples){
    const grey=material(hair.color.clone().lerp(new THREE.Color(0xaca09a),appearance.greyTemples),'hair',surfaces);
    for(const mesh of headFrame.children.filter(mesh=>/temple|long-side|bob-side|bun-back|crop/.test(mesh.name)))mesh.material=grey;
  }
  if(isNpc&&appearance?.beard){
    const hairParts=headFrame.children.filter(mesh=>mesh.material.userData.pixelSurface==='hair');
    if(hairParts.length===CHARACTER_SURFACE_PART_LIMITS.hair){
      const part=hairParts.find(mesh=>mesh.name==='hair-crown-lock')??
        hairParts.find(mesh=>['hair-back','hair-bob-back'].includes(mesh.name));
      part.removeFromParent();
      part.geometry.dispose();
    }
    box(headFrame,'short-beard',.067,.033,.016,0,1.516,-.091,hair);
  }
  if(isNpc&&appearance?.frames){
    const frames=material(appearance.frames,null,surfaces);
    for(const {white} of eyes){
      white.material=frames;
      white.scale.set(1.6,1.6,1);
    }
  }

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

  const faceSeed = ((Math.trunc(Number(variant) || 0) * 2654435761) ^ (isNpc ? 0x9e3779b9 : 0x517cc1b7)) >>> 0;
  const blinkHash = Math.imul(faceSeed ^ (faceSeed >>> 16), 0x45d9f3b) >>> 0;
  const blinkPeriod = 2.8 + (blinkHash % 181) / 100;
  const blinkPhase = ((blinkHash >>> 8) % 1000) / 1000 * blinkPeriod;
  const capturePart = (mesh) => ({
    mesh,
    position: mesh.position.clone(),
    scale: mesh.scale.clone(),
    rotation: mesh.rotation.clone(),
    material: mesh.material,
    visible: mesh.visible,
    renderEnabled: mesh.userData.renderEnabled,
  });
  let faceBaseline = null;
  function captureFaceBaseline() {
    faceBaseline = {
      eyes: eyes.map(({side, white, pupil}) => ({side, white: capturePart(white), pupil: capturePart(pupil)})),
      mouth: capturePart(mouth),
      pupilColor: pupilMat.color.getHex(),
      mouthColor: mouthMat.color.getHex(),
    };
  }
  function restorePart(base) {
    const {mesh} = base;
    mesh.position.copy(base.position);
    mesh.scale.copy(base.scale);
    mesh.rotation.copy(base.rotation);
    mesh.material = base.material;
    mesh.visible = base.visible;
    if (base.renderEnabled === undefined) delete mesh.userData.renderEnabled;
    else mesh.userData.renderEnabled = base.renderEnabled;
  }
  function restoreFaceBaseline() {
    if (!faceBaseline) return;
    for (const entry of faceBaseline.eyes) {
      restorePart(entry.white);
      restorePart(entry.pupil);
    }
    restorePart(faceBaseline.mouth);
    pupilMat.color.setHex(faceBaseline.pupilColor);
    mouthMat.color.setHex(faceBaseline.mouthColor);
  }
  function applyEyeTransform(eyeKey) {
    const spec = EXPRESSION_TRANSFORMS.eyes[eyeKey] ?? EXPRESSION_TRANSFORMS.eyes.neutral;
    for (const entry of faceBaseline.eyes) {
      const {side, white, pupil} = entry;
      restorePart(white);
      restorePart(pupil);
      if (spec.winkSide && side !== spec.winkSide) continue;
      white.mesh.scale.set(
        white.scale.x * spec.whiteScale[0],
        white.scale.y * spec.whiteScale[1],
        white.scale.z * spec.whiteScale[2],
      );
      white.mesh.position.set(
        white.position.x + side * spec.whiteOffset[0],
        white.position.y + spec.whiteOffset[1],
        white.position.z + spec.whiteOffset[2],
      );
      white.mesh.rotation.z = white.rotation.z + side * spec.rotZ;
      if (spec.swapInk) white.mesh.material = ink;
      pupil.mesh.scale.set(
        pupil.scale.x * spec.pupilScale[0],
        pupil.scale.y * spec.pupilScale[1],
        pupil.scale.z * spec.pupilScale[2],
      );
      pupil.mesh.position.set(
        pupil.position.x + side * spec.pupilOffset[0],
        pupil.position.y + spec.pupilOffset[1],
        pupil.position.z + spec.pupilOffset[2],
      );
      if (spec.pupilHidden) {
        pupil.mesh.visible = false;
        pupil.mesh.userData.renderEnabled = false;
      }
    }
    pupilMat.color.setHex(spec.pupilColor ?? faceBaseline.pupilColor);
  }
  function applyMouthTransform(mouthKey) {
    const spec = EXPRESSION_TRANSFORMS.mouth[mouthKey] ?? EXPRESSION_TRANSFORMS.mouth.neutral;
    const base = faceBaseline.mouth;
    restorePart(base);
    base.mesh.scale.set(
      base.scale.x * spec.scale[0],
      base.scale.y * spec.scale[1],
      base.scale.z * spec.scale[2],
    );
    base.mesh.position.set(
      base.position.x + spec.offset[0],
      base.position.y + spec.offset[1],
      base.position.z + spec.offset[2],
    );
    base.mesh.rotation.z = base.rotation.z + spec.rotZ;
    mouthMat.color.setHex(spec.color ?? faceBaseline.mouthColor);
  }
  captureFaceBaseline();

  let activeExpression = null;
  let autoBlinkActive = false;
  function setFaceExpression(frame) {
    if (frame == null) {
      if (activeExpression !== null || autoBlinkActive) {
        activeExpression = null;
        autoBlinkActive = false;
        restoreFaceBaseline();
      } else {
        restoreFaceBaseline();
      }
      return;
    }
    const nextEyes = frame.blink ? 'blink' : (frame.eyes ?? 'neutral');
    const nextMouth = frame.mouth ?? 'neutral';
    if (activeExpression && activeExpression.eyes === nextEyes && activeExpression.mouth === nextMouth) {
      return;
    }
    activeExpression = {eyes: nextEyes, mouth: nextMouth};
    autoBlinkActive = false;
    applyEyeTransform(nextEyes);
    applyMouthTransform(nextMouth);
  }
  function updateFace(timeS) {
    if (activeExpression !== null) return;
    const t = Number.isFinite(timeS) && timeS >= 0 ? timeS : 0;
    const isBlinking = ((t + blinkPhase) % blinkPeriod) < 0.12;
    if (isBlinking === autoBlinkActive) return;
    autoBlinkActive = isBlinking;
    applyEyeTransform(isBlinking ? 'blink' : 'neutral');
  }

  let currentPlayer = customPlayer;
  function setPlayerAppearance(value) {
    const next = normalizePlayerAppearance(value);
    restoreMorph();
    const nextBody=legacyBody?legacyMetrics:resolveBodyMetrics(value?.bodyMorph);
    const changed=JSON.stringify(nextBody)!==JSON.stringify(body) ||
      !currentPlayer || !Object.keys(next).every(field=>next[field]===currentPlayer[field]);
    body=nextBody;
    if(!changed){
      applyMorph();
      return false;
    }
    restoreFaceBaseline();
    applyFace(next);
    captureFaceBaseline();
    if (activeExpression) {
      applyEyeTransform(activeExpression.eyes);
      applyMouthTransform(activeExpression.mouth);
    } else if (autoBlinkActive) {
      applyEyeTransform('blink');
    }
    skin.color.setHex(SKINS[next.skinTone]);
    headSkin.color.setHex(SKINS[next.skinTone]);
    hair.color.setHex(HAIR[next.hairColor]);
    shirt.color.setHex(PLAYER_SHIRTS[next.shirtColor]);
    setShirtTrim(trim.color, shirt.color);
    if (hairStyle !== next.hairStyle) {
      for (const mesh of headFrame.children.filter(child => child.material === hair)) {
        headFrame.remove(mesh);
        mesh.geometry.dispose();
      }
      hairStyle = next.hairStyle;
      addHair(headFrame, hairStyle, hair,recipe,isNpc);
    }
    currentPlayer = next;
    applyMorph();
    return true;
  }

  const arms = [];
  const legs = [];
  const knees = [];
  const elbows = [];
  const palms = [];
  const soles = [];
  const soleMaterial=isNpc?material(recipe.sole,'leather',surfaces):null;
  const shoeUpper=isNpc?material(shoe.color,'cloth',surfaces):shoe;
  for (const side of [-1, 1]) {
    const arm = new THREE.Group();
    arm.name = side < 0 ? 'arm-left' : 'arm-right';
    arm.position.set(side*shoulderX,shoulderY,0);
    rig.add(arm);
    box(arm,'sleeve',sleeveWidth,.289,.137,0,-.126,0,shirt);
    const elbow=new THREE.Group(), palm=new THREE.Group();
    elbow.position.y=-UPPER_ARM;
    arm.add(elbow);
    box(elbow,'sleeve-cuff',recipe.cuff,.265,.105,0,-.0925,0,isNpc?trim:shirt);
    palm.position.y=-LOWER_ARM-HAND_REACH;
    elbow.add(palm);
    box(palm,'hand',.074,.099,.068,0,.026,0,skin);
    box(palm,'thumb',.026,.05,.03,-side*.036,.032,-.026,skin);
    elbows.push(elbow);
    palms.push(palm);
    arms.push(arm);

    const leg = new THREE.Group();
    leg.name = side < 0 ? 'leg-left' : 'leg-right';
    leg.position.set(side*.087,hipY,0);
    rig.add(leg);
    box(leg,'trouser-leg',.143,.417,.164,0,-.1795,0,trousers);
    const knee=new THREE.Group(), foot=new THREE.Group();
    knee.position.y=-THIGH;
    leg.add(knee);
    box(knee,'trouser-cuff',.111,.404,.120,0,-.161,0,trousers);
    foot.position.y=-SHIN;
    knee.add(foot);
    box(foot,'shoe',.125,isNpc?.065:.084,CHARACTER_BODY.shoeLength,0,(isNpc?.0515:.042)-ANKLE_Y,-.058,shoeUpper);
    if(isNpc)box(foot,'shoe-sole',.127,.019,CHARACTER_BODY.shoeLength,0,.0095-ANKLE_Y,-.058,soleMaterial);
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
    capParts.push(box(headFrame,'cap-crown',.203,.056,.205,0,1.759,.003,capTint),
      box(headFrame,'cap-brim',.18,.023,.085,0,1.742,-.124,capTint));
  }
  if(outerwear&&!isNpc)box(torso,'scarf',.147,.061,.155,0,1.437,-.029,trim);

  const bag=appearance?.bag??(!isNpc||style===1?1:0);
  if (bag===1) {
    box(torso,'travel-bag',.264,.371,.118,0,1.19,.167,bagTint).receiveShadow = false;
    box(torso,'bag-pocket',.231,.085,.033,0,1.309,.231,shirt).receiveShadow = false;
  }
  if(bag===2){
    box(torso,'crossbody-bag',.164,.174,.064,.145,1.013,-.141,bagTint).receiveShadow = false;
    const strap = box(torso,'crossbody-strap',.022,.385,.013,.033,1.212,-.133,shirt);
    strap.rotation.z=.57;
    strap.receiveShadow = false;
  }else if(bag===3){
    box(palms[0],'tote-bag',.129,.243,.187,0,-.204,.012,bagTint).receiveShadow = false;
    box(palms[0],'tote-handle',.044,.106,.083,0,-.051,.002,shirt).receiveShadow = false;
  }
  if(isNpc){
    // The base kit plus two reserved canopy pieces, including when folded.
    let clothUsed=16+(outerwear===1||outerwear===2?2:0)+(bag?2:0);
    box(torso,'shirt-hem',shirtWidth+.004,recipe.hem,.238,0,.883+recipe.hem/2,0,trim);
    if(bag===1&&clothUsed+2<=CHARACTER_SURFACE_PART_LIMITS.cloth){
      for(const side of [-1,1]){
        const strap = box(torso,'backpack-strap',.027,.295,.015,side*.115,1.255,-.123,trim);
        strap.rotation.z=side*.09;
        strap.receiveShadow = false;
      }
      clothUsed+=2;
    }
    const streetAccessory=!legacyBody?(appearance?.streetAccessory!==undefined?appearance.streetAccessory:npcStreetAccessory(variant)):null;
    const clothLimit=CHARACTER_SURFACE_PART_LIMITS.cloth;
    if(streetAccessory==='milk-tea-bag'&&bag!==3&&clothUsed+3<=clothLimit){
      const bagMat=material(0xd7b98e,'cloth',surfaces);
      const cupMat=material(0xe8efe8,'cloth',surfaces);
      const strawMat=material(0x4c7c6b,'cloth',surfaces);
      box(palms[1],'accessory-milk-tea-bag',.088,.099,.061,0,-.065,-.012,bagMat);
      box(palms[1],'accessory-milk-tea-cup',.061,.083,.061,0,-.043,-.012,cupMat);
      box(palms[1],'accessory-milk-tea-straw',.011,.055,.011,.008,.006,-.012,strawMat);
      clothUsed+=3;
    }else if(streetAccessory==='folded-umbrella'&&clothUsed+2<=clothLimit){
      const foldMat=material(recipe.umbrella,'cloth',surfaces);
      const gripMat=material(0x30343a,'cloth',surfaces);
      box(palms[0],'accessory-folded-umbrella',.033,.156,.033,0,-.098,-.01,foldMat);
      box(palms[0],'accessory-folded-umbrella-handle',.018,.042,.018,0,-.012,-.01,gripMat);
      clothUsed+=2;
    }else if(streetAccessory==='delivery-helmet'&&outerwear!==2&&clothUsed+2<=clothLimit){
      const helmetColor=((Math.trunc(Number(variant)||0)&1)===0)?0xf2b738:0x2f7ec4;
      const helmetMat=material(helmetColor,'cloth',surfaces);
      const visorMat=material(0x282d33,'cloth',surfaces);
      capParts.push(
        box(headFrame,'accessory-delivery-helmet',.204,.058,.212,0,1.755,.003,helmetMat),
        box(headFrame,'accessory-delivery-visor',.176,.022,.056,0,1.734,-.112,visorMat),
      );
      clothUsed+=2;
    }else if(streetAccessory==='sun-hat'&&outerwear!==2&&clothUsed+2<=clothLimit){
      const hatMat=material(((Math.trunc(Number(variant)||0)&1)===0)?0xc8b48e:0x4d5d6b,'cloth',surfaces);
      capParts.push(
        box(headFrame,'accessory-sun-hat-crown',.196,.052,.198,0,1.756,.002,hatMat),
        box(headFrame,'accessory-sun-hat-brim',.248,.016,.248,0,1.732,-.008,hatMat),
      );
      clothUsed+=2;
    }
  }
  const cameraProp = new THREE.Group(); cameraProp.name = 'travel-camera';
  cameraProp.position.set(0,.042,-.042); palms[0].add(cameraProp);
  const cameraParts = [
    box(cameraProp,'camera-body',.127,.080,.047,0,0,0,shoe),
    box(cameraProp,'camera-lens',.048,.048,.040,0,0,-.036,ink),
    box(cameraProp,'camera-glass',.031,.031,.007,0,0,-.059,isNpc?eyeWhite:trim),
  ];
  for (const part of cameraParts) part.userData.renderEnabled = false;
  cameraProp.visible = false;
  const umbrella=new THREE.Group(),glow=new THREE.Group();
  const umbrellaParts=[];
  let glowPart;
  if(isNpc){
    umbrella.name='umbrella';glow.name='hand-glow';
    rig.add(umbrella,glow);
    const canopy=material(appearance?.umbrellaColor??recipe.umbrella,'cloth',surfaces);
    const canopyEdge=material(canopy.color.clone().multiplyScalar(.72),'cloth',surfaces);
    umbrellaParts.push(
      box(umbrella,'umbrella-handle',.022,1.01,.022,0,.48,0,shoe),
      box(umbrella,'umbrella-canopy',1.06,.045,1.08,-.12,.983,.11,canopyEdge),
      box(umbrella,'umbrella-crown',.82,.061,.85,-.12,1.03,.11,canopy),
    );
    const warm=new THREE.MeshBasicMaterial({color:0xffb86b});
    warm.userData.pixelSurface='glow';
    glowPart=box(glow,'warm-light',1,1,1,0,0,0,warm);
  }
  let rainGear;
  const grip=new THREE.Vector3();
  const streetHand = isNpc?null:new THREE.Group();
  if (streetHand) {
    streetHand.name = 'street-life-hand';
    streetHand.position.set(0,.02,-.043);
    palms[1].add(streetHand);
  }
  const foodOffHand = isNpc?null:new THREE.Group();
  if (foodOffHand) {
    foodOffHand.name = 'food-off-hand';
    foodOffHand.position.set(0,.02,-.043);
    foodOffHand.visible = false;
    palms[0].add(foodOffHand);
  }
  const foodController = isNpc ? null : createFoodActionController();
  let foodOwnedMainProp = false;
  let foodExpressionOwned = false;
  const foodMouthPos = new THREE.Vector3();
  const foodWristQuat = new THREE.Quaternion();
  function syncFoodVisuals() {
    if (!foodController || !streetHand) return;
    const activeSpec = foodController.getActivePropSpec();
    if (activeSpec) {
      foodOwnedMainProp = true;
      buildFoodMainProp(streetHand, activeSpec);
    } else if (foodOwnedMainProp) {
      foodOwnedMainProp = false;
      buildFoodMainProp(streetHand, null);
    }
    const offMode = foodController.getOffHandMode();
    buildFoodOffHandProp(foodOffHand, offMode, activeSpec, foodController.getStickyStretch());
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
  const limbVisuals=arms.map((arm,i)=>[
    arm.getObjectByName('sleeve'), elbows[i].getObjectByName('sleeve-cuff'),
    legs[i].getObjectByName('trouser-leg'), knees[i].knee.getObjectByName('trouser-cuff'),
  ]);
  function resetRideStretch(mesh){
    const ratio=mesh.userData.rideStretch;
    if(!ratio||ratio===1)return;
    mesh.position.y/=ratio;
    mesh.scale.y/=ratio;
    mesh.userData.rideStretch=1;
  }
  function stretchRide(first,second,joint,end,length){
    const ratio=joint.userData.rideCompensation;
    end.position.y=-length*ratio;
    first.position.y*=ratio;
    first.scale.y*=ratio;
    first.userData.rideStretch=ratio;
    second.position.y*=ratio;
    second.scale.y*=ratio;
    second.userData.rideStretch=ratio;
  }
  let wasCycling=false, lastPose;
  let solveArm, solveLeg, restoreBody = [], topY=body.crownY;
  const save = (node) => {
    const position=node.position.clone(), scale=node.scale.clone();
    restoreBody.push(()=>{
      node.position.copy(position);node.scale.copy(scale);
      if(node.isMesh&&node.material?.map?.userData?.repeatMetres)boxSurfaceUV(node.geometry,node.material.map.userData.repeatMetres,scale);
    });
  };
  function stretch(node,x,y,z,positionY=0,anchorY=0){
    save(node);
    node.position.set(node.position.x*x,positionY+(node.position.y-anchorY)*y,node.position.z*z);
    node.scale.multiply(new THREE.Vector3(x,y,z));
    if(node.isMesh&&node.material?.map?.userData?.repeatMetres)boxSurfaceUV(node.geometry,node.material.map.userData.repeatMetres,node.scale);
  }
  function restoreMorph(){
    for(const parts of limbVisuals)for(const mesh of parts)resetRideStretch(mesh);
    for(const restore of restoreBody.reverse())restore();
    restoreBody=[];
  }
  function applyMorph(){
    restoreMorph();
    const {s,headWidth,headHeight,headDepth,crownY,chestWidth,chestDepth,hemY,collarY}=body;
    const headX=headWidth/.165, headScaleY=headHeight/.26, headZ=headDepth/.181;
    const chestX=chestWidth/.374, chestY=(collarY-hemY)/.548, chestZ=chestDepth/.231;
    const centerY=crownY-headHeight/2;
    const collar=torso.getObjectByName('shirt-collar');
    const neck=torso.getObjectByName('neck');
    for(const node of torso.children){
      if(node===headFrame||!node.isMesh||node.name==='character-chest-decal')continue;
      if(node===neck){
        const bottom=collarY-.018*s, top=crownY-headHeight+.019*s;
        stretch(node,headX,(top-bottom)/.096,headZ,(top+bottom)/2,1.452);
      }else if(node===collar){
        stretch(node,chestX,s,chestZ,collarY-.018*s,1.407);
      }else{
        stretch(node,chestX,chestY,chestZ,hemY,.879);
      }
    }
    save(headFrame);
    headFrame.scale.set(headX,headScaleY,headZ);
    headFrame.position.y=centerY-HEAD_CENTER*headScaleY;
    for(const node of headFrame.children){
      if(node.isMesh&&node.material?.map?.userData?.repeatMetres){
        save(node);
        boxSurfaceUV(node.geometry,node.material.map.userData.repeatMetres,new THREE.Vector3().multiplyVectors(node.scale,headFrame.scale));
      }
    }
    topY=crownY;
    const bounds=new THREE.Box3();
    for(const node of headFrame.children){
      if(!node.isMesh||!node.visible)continue;
      if(!node.geometry.boundingBox)node.geometry.computeBoundingBox();
      node.updateMatrix();
      bounds.copy(node.geometry.boundingBox).applyMatrix4(node.matrix);
      topY=Math.max(topY,bounds.max.y*headScaleY+headFrame.position.y);
    }
    stretch(pelvis,body.pelvisWidth/.289,body.pelvisHeight/.12,body.pelvisDepth/.207);
    for(let i=0;i<2;i++){
      const sleeve=arms[i].getObjectByName('sleeve'), cuff=elbows[i].getObjectByName('sleeve-cuff');
      stretch(sleeve,body.sleeveWidth/.104,s,body.sleeveDepth/.137);
      stretch(cuff,legacyBody?1:body.sleeveWidth/.104,s,body.sleeveDepth/.137);
      stretch(palms[i].getObjectByName('hand'),body.palmWidth/.074,s,headZ*.65);
      const thumb=palms[i].getObjectByName('thumb');
      if(thumb)stretch(thumb,body.palmWidth/.074,s,headZ*.65);
      stretch(legs[i].getObjectByName('trouser-leg'),body.legWidth/.143,body.thigh/THIGH,body.legDepth/.164);
      stretch(knees[i].knee.getObjectByName('trouser-cuff'),body.legWidth/.143,body.shin/SHIN,body.legDepth/.164);
      for(const part of knees[i].foot.children){
        if(part.isMesh)stretch(part,body.legWidth/.143,1,1);
      }
    }
    solveArm=limbSolver(body.upperArm,body.forearm,1);
    solveLeg=limbSolver(body.thigh,body.shin,-1);
    pose(lastPose,true);
  }
  root.userData.characterBody={
    restore:restoreMorph, apply:applyMorph, metrics:()=>body, decal,
  };
  const target=new THREE.Vector3();
  const grips=[new THREE.Vector3(),new THREE.Vector3()];
  const umbrellaRotation=new THREE.Quaternion();
  const contact=root.userData.walkContact={spread:0,center:0};
  let rainOpen=false, rainCast=false, presentationReduced=false, presentationQuality;
  let umbrellaAllowed=false, freeArmX=0, umbrellaShadowChanged=false;
  const syncUmbrella=()=>{
    if(isNpc)return;
    const open=rainOpen&&umbrellaAllowed&&root.visible&&!streetHand.userData.visual&&
      !(foodController?.isHoldingOrActing())&&!root.userData.streetToyHand&&
      !root.userData.streetToyPose;
    if(open&&!rainGear){
      rainGear=playerUmbrella();
      palms[1].add(rainGear.mesh);
    }
    if(!rainGear)return;
    arms[1].rotation.x=open?.48:freeArmX;
    if(open){
      umbrellaRotation.copy(arms[1].quaternion).multiply(elbows[1].quaternion).multiply(palms[1].quaternion);
      rainGear.mesh.quaternion.copy(umbrellaRotation.invert());
      placeProp(umbrella,1,true);
      rainGear.mesh.scale.y=Math.max(1,(topY+.035-grip.y)/.959);
    }
    umbrellaShadowChanged ||= rainGear.mesh.castShadow!==Boolean(open&&rainCast);
    rainGear.setOpen(open,rainCast,appearance?.umbrellaColor??(root.userData.peopleVisual??recipe).umbrella);
  };
  const {saddle,gripX,gripY,gripZ,steeringPivotZ,pedalX,pedalY,pedalTravelZ}=CHARACTER_BIKE_CONTACTS;
  const seatContact=new THREE.Object3D();
  seatContact.position.y=-PELVIS_HEIGHT/2;
  pelvis.add(seatContact);
  function pose({mode='idle',verticalVelocity=0,jumpHeight=Infinity,landing=0,steer=0,phase=0,speed,run=false,dt=0,polish=false,idlePhase=phase,
    umbrellaOpen=false,handGlow=false,lantern=false,bikePitch=0,bikeLean=0,
    pitch=bikePitch,lean=bikeLean,trick=null,quality=presentationQuality??'medium',reducedMotion=presentationReduced,photo=false,turntable=false} = {}, preservePose=false) {
    lastPose=arguments[0];
    const {hipY,shoulderY,shoulderX,legX,thigh,shin,upperArm,forearm,pelvisHeight}=body;
    const jumping=mode==='jump';
    // Reach toward the next support during the last part of the descent.
    const reach=jumping&&verticalVelocity<0?1-THREE.MathUtils.smoothstep(jumpHeight,0,.85):0;
    const walking=mode==='walk';
    const gait=groundGait(walking?(speed??(run?RUN_SPEED:isNpc?MOVE_SPEED:WALK_SPEED)):reach*(speed??0),thigh+shin,run,isNpc);
    const gaitActive=walking&&gait.range>0;
    const step=Math.PI;
    const cycle=step*2;
    const progress=((phase%cycle)+cycle)%cycle/step;
    const supportZ=gait.range*(2*(progress%1)-1);
    const compression=!isNpc&&(walking||mode==='idle') ? .67*landing : 0;
    const plantFlex=isNpc?0:Math.min(1,gait.range/.18)*(.16+.33*Math.sin(phase)**2);
    const supportFlex=plantFlex+compression;
    const hipBob=Math.sqrt(thigh**2+shin**2+2*thigh*shin*Math.cos(supportFlex)-supportZ**2)-(thigh+shin);
    if(rainGear?.mesh.visible)arms[1].rotation.x=freeArmX;
    const scooter=mode==='scooter', cycling=mode==='bike'||scooter;
    const swimming=mode==='swim'||mode==='swimming';
    const tuck=THREE.MathUtils.smoothstep(verticalVelocity,-7,6);
    const seated=mode==='seated';
    const photographing=mode==='photo'||mode==='selfie'||mode==='camera'||mode==='group-photo';
    const toy=cycling||swimming?null:root.userData.streetToyPose;
    const toyHand=!cycling&&!swimming&&root.userData.streetToyHand;
    const foodSuppressedReason=cycling?'cycling':swimming?'swimming':jumping?'jumping':photographing?'photographing':(toy||toyHand||trick)?'street-toy':null;
    const foodSuppressed=Boolean(foodSuppressedReason);
    if(foodController){
      foodController.step(preservePose?0:dt,{suppressed:foodSuppressed,reason:foodSuppressedReason});
      syncFoodVisuals();
    }
    const carrying=Boolean(streetHand?.userData.visual)&&!cycling&&!swimming&&!jumping;
    if(streetHand)streetHand.visible=carrying&&!toyHand;
    if(foodOffHand)foodOffHand.visible=Boolean(foodOffHand.children.length)&&!foodSuppressed;
    const leavingRide=wasCycling&&!cycling;
    const blend=preservePose?0:dt>0&&!leavingRide?1-Math.exp(-18*dt):1;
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
    const restAngle=turntable&&mode==='idle'?Math.asin(.02/(thigh+shin)):0;
    const targetHip=hipY+hipBob-(thigh+shin)*(1-Math.cos(restAngle));
    const pelvisY=cycling?seat[1]+pelvisHeight/2:seated?.60:jumping?
      THREE.MathUtils.lerp(pelvis.position.y,targetHip,Math.max(blend,reach)):targetHip;
    pelvis.position.set(0,pelvisY,cycling?seat[2]:0);
    const reachYaw=cycling?steer*.5:0;
    let leanForward=swimming?.85:gaitActive?gait.lean:0, shoulderReach=0;
    if(cycling){
      const sin=Math.sin(steer),cos=Math.cos(steer);
      const scooterGrip=CHARACTER_SCOOTER_CONTACTS.grip, pivot=scooter?CHARACTER_SCOOTER_CONTACTS.steeringPivotZ:steeringPivotZ;
      const x=scooter?scooterGrip[0]:gripX, y=scooter?scooterGrip[1]:gripY;
      const z=scooter?scooterGrip[2]-pivot:gripZ;
      for(const [i,point] of grips.entries()){
        const side=i?1:-1;
        point.set(side*x*cos+z*sin,y,pivot+z*cos-side*x*sin);
      }
      const armLength=upperArm+forearm, rise=shoulderY-hipY;
      const yawX=shoulderX*Math.cos(reachYaw), yawZ=shoulderX*Math.sin(reachYaw);
      leanForward=scooter?.82:.65;
      let best=Infinity;
      for(let offset=-4;offset<=8;offset++){
        const candidate=leanForward+offset*.075;
        const cosPitch=Math.cos(candidate), sinPitch=Math.sin(candidate);
        // Prefer a neutral comfortable bend but extend the torso toward
        // the bars before asking either arm to exceed its resting reach.
        let cost=offset*offset*.0003, maxReach=0;
        for(const [i,point] of grips.entries()){
          const side=i?1:-1;
          const reach=point.distanceTo(target.set(side*yawX,
            pelvisY+cosPitch*rise-side*yawZ*sinPitch,seat[2]-sinPitch*rise-side*yawZ*cosPitch));
          cost+=Math.max(0,reach/armLength-.93)**2;
          maxReach=Math.max(maxReach,reach);
        }
        if(cost<best){
          best=cost;
          torso.rotation.x=-candidate;
          shoulderReach=Math.min(.035,Math.max(0,maxReach-armLength*1.13)*1.7);
        }
      }
      leanForward=-torso.rotation.x;
    }
    torso.rotation.x=leanForward?-leanForward:0;
    torso.position.set(0,hipY,0).applyAxisAngle(X_AXIS,torso.rotation.x).negate().add(pelvis.position);
    torso.position.z-=shoulderReach;
    const neckPivotY=body.crownY-body.headHeight;
    headFrame.rotation.x=cycling?.53:swimming?.42:(toy?.kind==='nod'?Math.sin(toy.progress*Math.PI)*.52:0);
    const pivot=neckPivotY-headFrame.position.y;
    headPivot.position.set(0,pivot,0).applyAxisAngle(X_AXIS,headFrame.rotation.x).negate();
    headPivot.position.y+=pivot;
    const headToy=toyMounts.head?.children[0];
    const duck=headToy?.name==='street-toy-bouncing-duck-hat';
    if(duck)headToy.position.y=toy?.kind==='nod'?.15*Math.sin(toy.progress*Math.PI):walking?.062*Math.abs(Math.sin(phase)):0;
    for(const cap of capParts){if(isNpc)cap.userData.renderEnabled=!duck;else cap.visible=!duck;}
    umbrellaAllowed=!photo&&!swimming&&(mode==='walk'||mode==='idle'||mode==='stand');
    const open=isNpc&&umbrellaOpen&&(mode==='walk'||mode==='idle')&&!trick;
    const lit=isNpc&&appearance?.nightGlow&&handGlow&&!photographing&&mode!=='stand'&&mode!=='wave';
    const recipeStride=(root.userData.peopleVisual??recipe).stride;
    const swing=-Math.cos(phase)*gait.arm*recipeStride*(isNpc?.30:1);
    const sway=gaitActive&&!reducedMotion&&quality!=='low'?Math.sin(phase)*(isNpc?.018:.022)*Math.min(1,gait.range/.18):0;
    torso.rotation.y=cycling?reachYaw:sway?-sway:0;
    pelvis.rotation.y=sway;
    contact.spread=gait.range*2;
    contact.center=-.058;
    for(let i=0;i<2;i++) {
      const side=i?1:-1, arm=arms[i], leg=legs[i], elbow=elbows[i], palm=palms[i];
      const {knee,foot}=knees[i];
      arm.position.set(side*shoulderX,shoulderY,0).applyEuler(torso.rotation).add(torso.position);
      leg.position.set(side*(scooter?.146:cycling?.102:legX),pelvis.position.y,pelvis.position.z);
      elbow.position.y=-upperArm;
      palm.position.y=-forearm;
      knee.position.y=-thigh;
      foot.position.y=-shin;
      const [sleeve,cuff,trouser,lower]=limbVisuals[i];
      if(cycling||leavingRide)for(const mesh of limbVisuals[i])resetRideStretch(mesh);
      if(cycling){
        target.copy(grips[i]);
        palm.quaternion.copy(solveArm(arm,elbow,target)).invert();
        stretchRide(sleeve,cuff,elbow,palm,forearm);
        palm.rotateY(steer);
        if(scooter){
          const [x,y,z]=CHARACTER_SCOOTER_CONTACTS.footboard;
          target.set(side*x,y+ANKLE_Y,z+.058);
        }else{
          target.set(side*pedalX,pedalY+ANKLE_Y,.058-side*pedalTravelZ*Math.cos(phase));
        }
        foot.quaternion.copy(solveLeg(leg,knee,target)).invert();
        stretchRide(trouser,lower,knee,foot,shin);
        continue;
      }
      const gesture=i===1&&!photographing?toy?.kind:null;
      const wave=((mode==='selfie'||mode==='wave'||mode==='group-photo')&&!carrying||gesture==='wave')&&i===1;
      const idleSway=!reducedMotion&&quality!=='low'&&polish&&mode==='idle'?Math.sin(idlePhase)*.025:0;
      const raise=gesture==='sip'||gesture==='blow'||gesture==='horn';
      const clap=trick?.action==='clap';
      const swimArmX=swimming?Math.sin(phase+i*Math.PI)*1.15+.65:0;
      const armSwing=isNpc?swing:swing*(run?.68:.42);
      const ax=swimming?swimArmX:clap?1.32:raise?1.48:gesture==='gift'?1.57:(carrying||toyHand)&&i===1?(photographing?1.08:.66):jumping?(i?.15:.30)*(.4+1.2*tuck):photographing&&i===0?.83:open&&i===1?.48:lit&&i===0?.31:
        (i?-1:1)*(armSwing+idleSway);
      const az=swimming?side*.35:clap?-side*.52*trickLift:jumping?side*(.06+.14*tuck):wave?2.35+Math.sin(phase*2)*.10:(restAngle?side*Math.PI/36:0);
      const gripBlend=(open&&i===1||lit&&i===0||swimming)?1:blend;
      if(gripBlend===1){arm.rotation.x=ax;arm.rotation.z=az;}
      else{arm.rotation.x+=(ax-arm.rotation.x)*gripBlend;arm.rotation.z+=(az-arm.rotation.z)*gripBlend;}
      arm.rotation.y=0;
      const abduct=Math.min(1,Math.abs(arm.rotation.z)/1.5);
      if(abduct>1e-4){
        const tuckX=abduct*Math.max(0,shoulderX-body.chestWidth*.5+body.sleeveWidth*.28);
        const tuckY=abduct*Math.max(0,body.sleeveWidth*.18);
        arm.position.set(side*(shoulderX-tuckX),shoulderY-tuckY,0).applyEuler(torso.rotation).add(torso.position);
      }
      const bentArm=(carrying||toyHand)&&i===1||photographing&&i===0;
      elbow.rotation.set(swimming?.35:raise?1.2:gesture==='gift'?0:bentArm?.65:gaitActive?
        gait.elbow+gait.elbowSwing*Math.cos(phase+i*Math.PI):0,0,0);
      palm.rotation.set(0,0,0);
      const jumpHip=.055+(i?.30:.56)*tuck;
      const jumpKnee=.10+(i?.59:.83)*tuck;
      if(gaitActive||compression>0||(!isNpc&&mode==='idle'&&!restAngle)||reach>0){
        const half=(progress+i)%2;
        const stance=half<1;
        const t=half%1;
        // Stance travels backwards at the same rate as the ground travels
        // forwards. Ease the returning foot inward to limit lift. The correction
        // and its derivative vanish at both contacts, preserving planted speed.
        const inward=isNpc?0:2*t*t*(1-t)*(1-t)*(2*t-1);
        const z=gait.range*(stance?2*t-1:1+2*t-12*t*t+8*t*t*t+inward);
        const lift=Math.sin(Math.PI*t)**2;
        const flex=stance?supportFlex:isNpc?gait.knee*lift:
          Math.max(supportFlex,Math.min(1.25,compression+Math.min(1,gait.range/.18)*.16*(1-lift)+gait.knee*lift));
        const length=Math.hypot(thigh+shin*Math.cos(flex),shin*Math.sin(flex));
        const offset=Math.atan2(shin*Math.sin(flex),thigh+shin*Math.cos(flex));
        const hip=-Math.asin(THREE.MathUtils.clamp(z/length,-1,1))+offset;
        leg.rotation.set(jumping?THREE.MathUtils.lerp(jumpHip,hip,reach):hip,0,0);
        knee.rotation.set(jumping?THREE.MathUtils.lerp(-jumpKnee,-flex,reach):-flex,0,0);
        foot.rotation.set(-leg.rotation.x-knee.rotation.x,0,0);
        continue;
      }
      const swimLegX=swimming?Math.sin(phase*2+i*Math.PI)*.32-.25:0;
      leg.rotation.x+=((swimming?swimLegX:seated?Math.PI/2:jumping?jumpHip:walking?swing*.55*(i?1:-1):side*restAngle)-leg.rotation.x)*blend;
      leg.rotation.y=leg.rotation.z=0;
      knee.rotation.x=swimming?-.22:seated?-Math.PI/2:jumping?
        THREE.MathUtils.lerp(knee.rotation.x,-jumpKnee,blend):0;
      knee.rotation.y=knee.rotation.z=0;
      foot.rotation.set(jumping?-leg.rotation.x-knee.rotation.x:restAngle?-side*restAngle:0,0,0);
    }
    let foodIkRight=false, foodIkLeft=false;
    if(foodController&&!foodSuppressed&&foodController.isHoldingOrActing()){
      // Compute mouth position in rig space for accurate cup/utensil alignment across all body morphs
      foodMouthPos.copy(mouth.position)
        .multiply(headFrame.scale)
        .add(headFrame.position)
        .add(headPivot.position)
        .applyEuler(torso.rotation)
        .add(torso.position);
      const foodEval=foodController.evaluatePose({
        body,
        mouthLocalInRig:foodMouthPos,
        mainPropMeta:streetHand?.userData.foodMeta??null,
        offHandPropMeta:foodOffHand?.userData.offHandMeta??null,
      });
      if(foodEval.active){
        if(foodEval.headPitch){
          headFrame.rotation.x+=foodEval.headPitch;
          headPivot.position.set(0,pivot,0).applyAxisAngle(X_AXIS,headFrame.rotation.x).negate();
          headPivot.position.y+=pivot;
        }
        if(foodEval.rightTarget){
          const lowerRot=solveArm(arms[1],elbows[1],foodEval.rightTarget);
          palms[1].quaternion.copy(lowerRot).invert();
          if(foodEval.rightWristEuler){
            foodWristQuat.setFromEuler(foodEval.rightWristEuler);
            palms[1].quaternion.multiply(foodWristQuat);
          }
          foodIkRight=true;
        }
        if(foodEval.leftTarget){
          const lowerRot=solveArm(arms[0],elbows[0],foodEval.leftTarget);
          palms[0].quaternion.copy(lowerRot).invert();
          if(foodEval.leftWristEuler){
            foodWristQuat.setFromEuler(foodEval.leftWristEuler);
            palms[0].quaternion.multiply(foodWristQuat);
          }
          foodIkLeft=true;
        }
        if(foodEval.expression){
          setFaceExpression(foodEval.expression);
          foodExpressionOwned=true;
        }else if(foodExpressionOwned){
          setFaceExpression(null);
          foodExpressionOwned=false;
        }
      }else if(foodExpressionOwned){
        setFaceExpression(null);
        foodExpressionOwned=false;
      }
    }else if(foodExpressionOwned){
      setFaceExpression(null);
      foodExpressionOwned=false;
    }
    if(streetHand)streetHand.rotation.set(foodIkRight||cycling?0:-arms[1].rotation.x-elbows[1].rotation.x,0,0);
    if(foodOffHand)foodOffHand.rotation.set(foodIkLeft||cycling?0:-arms[0].rotation.x-elbows[0].rotation.x,0,0);
    if(toyMounts.hand)toyMounts.hand.rotation.x=streetHand.rotation.x;
    if(!isNpc)cameraProp.visible=photographing;
    cameraProp.rotation.x=cycling?0:-arms[0].rotation.x-elbows[0].rotation.x;
    for(const part of cameraParts)part.userData.renderEnabled=photographing;
    if(isNpc){
      placeProp(umbrella,1,open);
      if(open)umbrella.scale.y=Math.max(1,(topY+.035-grip.y)/.9605);
      placeProp(glow,0,Boolean(lit));
      for(const part of umbrellaParts)part.userData.renderEnabled=open;
      glowPart.userData.renderEnabled=Boolean(lit);
      glowPart.scale.set(lantern?.13:.12,lantern?.15:.17,lantern?.13:.02);
    }
    freeArmX=arms[1].rotation.x;
    syncUmbrella();
    root.userData.pose=mode;root.userData.speed=speed??0;
  }
  function presentWeather({open,quality,mobile,reducedMotion}){
    rainOpen=open;
    rainCast=quality==='high'&&!mobile;
    if(quality){presentationQuality=quality;presentationReduced=reducedMotion;}
    syncUmbrella();
    const shadowChanged=umbrellaShadowChanged;
    umbrellaShadowChanged=false;
    return shadowChanged;
  }
  // Standing heights are stable across pose changes. Contact points follow the
  // active rig and are returned in world space, including the caller's transform.
  function getBodyAnchors() {
    return {eyeY:body.eyeY,crownY:body.crownY,topY,shoulderY:body.shoulderY,eyeDepth:.092*body.headDepth/.181};
  }
  function advanceGait(distance,speed,run=false){
    const {range}=groundGait(speed,body.thigh+body.shin,run,isNpc);
    return range>0?distance*Math.PI/(2*range):0;
  }
  function getContactPoints() {
    const worldPoint=node=>node.getWorldPosition(new THREE.Vector3());
    return {hands:palms.map(worldPoint),feet:soles.map(worldPoint),seat:worldPoint(seatContact)};
  }
  function syncFoodPlay(state, event = null) {
    if (!foodController) return null;
    const next = foodController.sync(state, event);
    syncFoodVisuals();
    syncUmbrella();
    return next;
  }
  function setFoodHeld(held, heldState = null) {
    if (!foodController) return null;
    const next = foodController.setHeld(held, heldState);
    syncFoodVisuals();
    syncUmbrella();
    return next;
  }
  function triggerFoodEvent(event, held = undefined) {
    if (!foodController) return false;
    const ok = foodController.triggerEvent(event, held);
    syncFoodVisuals();
    syncUmbrella();
    return ok;
  }
  function getFoodActionState() {
    return foodController ? foodController.getState() : null;
  }
  function disposeFoodProps() {
    let count = 0;
    if (streetHand) {
      count += disposeObject3D(streetHand);
      streetHand.userData.visual = null;
      streetHand.userData.propSignature = null;
      streetHand.userData.foodMeta = null;
    }
    if (foodOffHand) {
      count += disposeObject3D(foodOffHand);
      foodOffHand.userData.offHandSignature = null;
      foodOffHand.userData.offHandMeta = null;
      foodOffHand.visible = false;
    }
    foodOwnedMainProp = false;
    if (foodController) foodController.setHeld(null, 'none');
    if (foodExpressionOwned) {
      setFaceExpression(null);
      foodExpressionOwned = false;
    }
    syncUmbrella();
    return count;
  }
  function setNightWeight(weight) {
    if (!nightRimUniforms) return 0;
    const clamped = Number.isFinite(weight) ? Math.max(0, Math.min(1, weight)) : 0;
    nightRimUniforms.uPlayerNightWeight.value = clamped;
    return clamped;
  }
  if (!isNpc) root.userData.setNightWeight = setNightWeight;
  applyMorph();
  return {root,arms,legs,pose,getBodyAnchors,getContactPoints,advanceGait,
    setFaceExpression,updateFace,
    setStreetProp:(visual,options)=>{
      if(streetHand){
        foodOwnedMainProp=false;
        setStreetProp(streetHand,visual,options);
        syncUmbrella();
      }
    },
    ...(!isNpc && {setNightWeight,setPlayerAppearance,presentWeather,syncFoodPlay,setFoodHeld,triggerFoodEvent,getFoodActionState,disposeFoodProps})};
}
