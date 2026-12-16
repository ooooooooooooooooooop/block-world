import {decodePlayerAppearance, PLAYER_APPEARANCE_OPTIONS} from './player-appearance.mjs';
import * as THREE from 'three';
import {CHARACTER_BODY, makeBlockPerson} from './character.mjs';
import {boxSurfaceUV, createPixelPalette} from './pixel-surfaces.mjs';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {peopleVisual} from './shared-people-visuals.mjs';

// The v1 choices occupy the same indices in v2, including the separate shirt dye.
const choices = {
  faceShape: ['方脸', '圆脸', '长脸', '宽脸', '窄下颌'],
  skinTone: ['浅棕', '浅杏', '暖棕', '暖杏', '深棕', '深褐', '蜜桃', '焦糖'],
  eyeShape: ['经典眼型', '宽眼', '高眼', '细眼', '垂眼', '上挑眼'],
  eyeSpacing: ['标准眼距', '近眼距', '远眼距', '紧凑眼距', '开阔眼距'],
  irisColor: ['墨黑', '琥珀', '榛绿', '深棕', '雾蓝', '石灰'],
  browShape: ['原版', '平眉', '弯眉', '浓眉', '挑眉', '八字眉'],
  mouthShape: ['经典嘴型', '宽嘴', '张嘴', '微笑', '薄唇', '嘟嘴'],
  blush: ['无腮红', '淡珊瑚', '莓子红'],
  freckles: ['无雀斑', '鼻梁雀斑', '双颊雀斑'],
  mustache: ['无胡须', '细胡须', '翘胡须'],
  hairStyle: ['短发', '马尾', '侧梳', '寸头', '发髻', '齐耳短发', '中分', '高马尾', '双辫',
    '蘑菇头', '层叠卷发', '刺猬头', '半扎发', '过肩发', '侧剃', '双丸子'],
  hairColor: ['炭棕', '栗棕', '暖栗', '墨黑', '灰褐', '金棕', '酒红', '靛蓝', '铜橘', '冷茶', '银灰', '玫瑰棕'],
  top: ['圆领上衣', '棒球夹克', '钓鱼马甲', '骑行衫', '立领外套', '宽松卫衣', '格纹衫', '围裙', '条纹针织衫', '拼色风衣'],
  shirtColor: ['天蓝', '青绿', '陶棕', '浅紫', '苔绿', '玫红'],
  bottoms: ['直筒裤', '黑牛仔', '多袋工装裤', '束脚裤', '浅牛仔', '七分裤', '卡其长裤', '运动短裤'],
  shoes: ['经典便鞋', '帆布鞋', '短雨靴', '骑行鞋', '跑鞋', '皮鞋', '登山鞋', '撞色板鞋'],
  glasses: ['无眼镜', '细方框', '黑宽框', '茶色太阳镜'],
  hat: ['无帽子', '鸭舌帽', '渔夫帽', '骑行帽', '针织帽'],
  backpack: ['无背包', '经典双肩包', '帆布斜挎包', '防水卷口包'],
  earrings: ['无耳饰', '银色耳钉', '金色耳坠'],
};

export const CHARACTER_V2_OPTIONS = Object.freeze(Object.fromEntries(
  Object.entries(choices).map(([field, options]) => [field, Object.freeze(options)]),
));

const DEFAULT_IDENTITY = Object.freeze({
  schemaVersion: 2,
  nickname: '',
  ...Object.fromEntries(Object.keys(CHARACTER_V2_OPTIONS).map(field => [field, 0])),
  backpack: 1,
});

const preset = (id, name, appearance) => Object.freeze({id, name, appearance: Object.freeze(appearance)});
export const CHARACTER_STYLE_PRESETS = Object.freeze([
  preset('changsha-trendy', '长沙潮人', {
    hairStyle: 6, hairColor: 9, top: 1, shirtColor: 3, bottoms: 1, shoes: 7,
    glasses: 1, hat: 0, backpack: 2, earrings: 1,
  }),
  preset('river-angler', '江边钓客', {
    hairStyle: 3, hairColor: 1, top: 2, shirtColor: 4, bottoms: 2, shoes: 2,
    glasses: 0, hat: 2, backpack: 3, earrings: 0,
  }),
  preset('city-cyclist', '骑行青年', {
    hairStyle: 7, hairColor: 3, top: 3, shirtColor: 1, bottoms: 3, shoes: 3,
    glasses: 3, hat: 3, backpack: 1, earrings: 0,
  }),
  preset('street-foodie', '街头食客', {
    hairStyle: 5, hairColor: 8, top: 8, shirtColor: 2, bottoms: 6, shoes: 1,
    glasses: 0, hat: 1, backpack: 2, earrings: 2,
  }),
]);

export const CHARACTER_PREVIEW_ACTIONS = Object.freeze(['idle', 'walk', 'run', 'ride', 'wave']);

const FACE_FIELDS = new Set([
  'faceShape', 'skinTone', 'eyeShape', 'eyeSpacing', 'irisColor', 'browShape',
  'mouthShape', 'blush', 'freckles', 'mustache',
]);

export function validateCharacterNickname(raw) {
  if (typeof raw !== 'string' || /[\p{Cc}\p{Cf}]/u.test(raw)) {
    return {ok: false, code: 'NICKNAME_CHARACTERS'};
  }
  const value = raw.trim();
  if (!value) return {ok: false, code: 'NICKNAME_REQUIRED'};
  if ([...value].length > 12) return {ok: false, code: 'NICKNAME_TOO_LONG'};
  if (!/^[\p{L}\p{N}]+(?:[ _·-][\p{L}\p{N}]+)*$/u.test(value)) {
    return {ok: false, code: 'NICKNAME_CHARACTERS'};
  }
  return {ok: true, value};
}

function validChoice(options, value) {
  return Number.isInteger(value) && value >= 0 && value < options.length;
}

export function normalizeCharacterIdentityV2(raw) {
  if (typeof raw === 'string') raw = decodePlayerAppearance(raw);
  if (!raw || typeof raw !== 'object') return {...DEFAULT_IDENTITY};
  const version = raw.schemaVersion ?? raw.version;
  if (version !== undefined && version !== 1 && version !== 2) return {...DEFAULT_IDENTITY};
  const identity = {...DEFAULT_IDENTITY};
  const options = version === 1 ? PLAYER_APPEARANCE_OPTIONS : CHARACTER_V2_OPTIONS;
  for (const [field, values] of Object.entries(options)) {
    if (Object.hasOwn(raw, field) && validChoice(values, raw[field])) identity[field] = raw[field] || 0;
  }
  if (Object.hasOwn(raw, 'nickname')) identity.nickname = validateCharacterNickname(raw.nickname).value ?? '';
  return identity;
}

export function createCharacterCreationSession({initial, isNewSave = true} = {}) {
  const original = normalizeCharacterIdentityV2(initial);
  let identity = original;
  const past = [], future = [];
  let angle = 0, view = 'face', action = 'idle';
  const faceLocked = isNewSave === false;

  function commit(patch) {
    if (!Object.entries(patch).some(([field, value]) => identity[field] !== value)) {
      return {ok: true, changed: false};
    }
    past.push(identity);
    identity = {...identity, ...patch};
    future.length = 0;
    return {ok: true, changed: true};
  }

  function setOption(field, value) {
    if (!Object.hasOwn(CHARACTER_V2_OPTIONS, field)) return {ok: false, code: 'UNKNOWN_OPTION'};
    if (faceLocked && FACE_FIELDS.has(field) && identity[field] !== value) {
      return {ok: false, code: 'FACE_LOCKED_AFTER_CREATION'};
    }
    if (!validChoice(CHARACTER_V2_OPTIONS[field], value)) return {ok: false, code: 'INVALID_OPTION'};
    return commit({[field]: value || 0});
  }

  return {
    get identity() { return {...identity}; },
    get preview() { return {angle, view, action}; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    isLocked: field => faceLocked && FACE_FIELDS.has(field),
    setOption,
    setNickname(value) {
      const result = validateCharacterNickname(value);
      return result.ok ? commit({nickname: result.value}) : result;
    },
    clearNickname: () => commit({nickname: ''}),
    applyPreset(id) {
      const style = CHARACTER_STYLE_PRESETS.find(entry => entry.id === id);
      return style ? commit(style.appearance) : {ok: false, code: 'UNKNOWN_PRESET'};
    },
    resetOption(field) {
      if (field === 'nickname') return commit({nickname: original.nickname});
      return setOption(field, original[field]);
    },
    undo() {
      if (!past.length) return false;
      future.push(identity);
      identity = past.pop();
      return true;
    },
    redo() {
      if (!future.length) return false;
      past.push(identity);
      identity = future.pop();
      return true;
    },
    setAngle(value) {
      if (!Number.isFinite(value)) return false;
      angle = ((value % 360) + 360) % 360;
      return true;
    },
    setView(value) {
      if (value !== 'face' && value !== 'full') return false;
      view = value;
      return true;
    },
    setAction(value) {
      if (!CHARACTER_PREVIEW_ACTIONS.includes(value)) return false;
      action = value;
      return true;
    },
  };
}

const EXTRA_SKINS = [0xf1b294, 0xa06946];
const EXTRA_HAIR_COLORS = [0x702d42, 0x344267, 0xaf5530, 0x55483e, 0xb6b8c4, 0x965964];
const IRIS_COLORS = [0x28292b, 0xad711f, 0x607447, 0x623923, 0x477393, 0x73787b];
const PANTS_COLORS = [0x35475b, 0x25262e, 0x6e7459, 0x343c45, 0x7092ab, 0x626566, 0xa38459, 0x586178];
const SHOE_COLORS = [0x24272a, 0xeee1cc, 0x445142, 0x21414b, 0xe1ece8, 0x634135, 0x6d5c42, 0xc66b50];
const FACE_SCALES = [[1,1], [1.06,.93], [.92,1.07], [1.16,1], [.87,.99]];
const EXTRA_EYES = [[1.3,.48,0], [1.03,.82,-.21], [1.12,.88,.24]];
const EXTRA_MOUTHS = [[1,.8], [1.22,.43], [.49,1.36]];

// Additional hairstyles use voxel pieces in head-local metres, above the brow line.
const HAIR_CUTS = [
  [[.079,.046,.045,-.049,.088,-.077],[.079,.046,.045,.049,.088,-.077]], // 中分
  [[.072,.087,.10,.016,.132,.107],[.058,.151,.058,.017,.037,.159]], // 高马尾
  [[.038,.185,.05,-.082,-.004,.07],[.038,.185,.05,.082,-.004,.07]], // 双辫
  [[.192,.074,.204,0,.088,.001],[.17,.036,.031,0,.062,-.091]], // 蘑菇头
  [[.083,.066,.10,-.061,.145,.02],[.082,.064,.10,.061,.144,-.026],[.06,.072,.053,.012,.154,-.064]], // 层叠卷发
  [[.035,.085,.063,-.055,.149,0],[.036,.109,.068,0,.165,-.017],[.034,.073,.064,.054,.143,.015]], // 刺猬头
  [[.143,.135,.054,0,.026,.093],[.063,.073,.073,0,.132,.095]], // 半扎发
  [[.038,.196,.117,-.084,-.013,.025],[.038,.196,.117,.084,-.013,.025],[.179,.197,.041,0,-.024,.09]], // 过肩发
  [[.139,.058,.203,-.023,.118,.005],[.061,.077,.037,-.05,.088,-.083]], // 侧剃
  [[.073,.079,.079,-.083,.15,.032],[.073,.079,.079,.083,.15,.032]], // 双丸子
];

export function applyCharacterV2Decorations(root, look) {
  const parts = new Map();
  root.traverse(mesh => {
    if (!mesh.isMesh) return;
    if (!parts.has(mesh.name)) parts.set(mesh.name, []);
    parts.get(mesh.name).push(mesh);
  });
  const first = name => parts.get(name)[0];
  const head = first('head');
  const frame = head.parent;
  const shirt = first('shirt-body');
  const cloth = shirt.material;
  const trim = first('shirt-collar').material;
  const meshes = [], materials = [], restore = [];
  const recipe = peopleVisual({top:look.top});
  function material(color) {
    const result = new THREE.MeshLambertMaterial({color});
    materials.push(result);
    return result;
  }
  function set(target, key, value) {
    const previous = target[key];
    restore.push(() => { target[key] = previous; });
    target[key] = value;
  }
  function setVector(vector, ...values) {
    const previous = vector.clone();
    restore.push(() => vector.copy(previous));
    vector.set(...values);
  }
  function setColor(target, color) {
    const previous = target.color.clone();
    restore.push(() => target.color.copy(previous));
    target.color.setHex(color);
  }
  let accent;
  const accentMaterial = () => accent ??= material(0xeadeb8);
  const metal = look.earrings ? material(look.earrings === 2 ? 0xe0ad59 : 0xc3d7e2) : null;
  const lens = look.glasses === 3 ? material(0x534138) : null;
  function piece(parent, material, width, height, depth, x, y, z, name = 'detail') {
    const geometry = new THREE.BoxGeometry(width, height, depth);
    if (material.map) boxSurfaceUV(geometry,material.map.userData.repeatMetres);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `appearance-v2-${name}`;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.position.set(x,y,z);
    parent.add(mesh);
    meshes.push(mesh);
    return mesh;
  }
  const previousRecipe=root.userData.peopleVisual;
  restore.push(()=>{
    if(previousRecipe)root.userData.peopleVisual=previousRecipe;
    else delete root.userData.peopleVisual;
  });
  root.userData.peopleVisual=recipe;
  const [headWidth, headHeight] = FACE_SCALES[look.faceShape];
  if (look.faceShape) setVector(head.scale,headWidth,headHeight,1);
  if (look.skinTone >= 6) setColor(head.material,EXTRA_SKINS[look.skinTone-6]);
  const hair = first('hair-cap').material;
  if (look.hairColor >= 6) setColor(hair,EXTRA_HAIR_COLORS[look.hairColor-6]);
  if (look.hairStyle >= 6) {
    for (const mesh of frame.children) {
      if (mesh.material === hair && mesh.name !== 'hair-cap') set(mesh,'visible',false);
    }
    if (look.hairStyle === 14) set(first('hair-cap').scale,'x',.84);
    for (const [w,h,d,x,y,z] of HAIR_CUTS[look.hairStyle-6]) {
      piece(frame,hair,w,h,d,x,head.position.y+y,z,`hair-${look.hairStyle}`);
    }
  }
  const faceInk = look.irisColor ? material(IRIS_COLORS[look.irisColor]) : null;
  const eyeY = CHARACTER_BODY.eyeY;
  for (const [i, white] of parts.get('eye-white').entries()) {
    const side = i === 0 ? -1 : 1;
    const pupil = parts.get('eye-pupil')[i];
    if (faceInk) set(pupil,'material',faceInk);
    const extraSpacing = [.033,.061][look.eyeSpacing-3];
    if (extraSpacing) for (const eye of [white,pupil]) set(eye.position,'x',side*extraSpacing);
    if (look.eyeShape >= 3) {
      const [x,y,tilt] = EXTRA_EYES[look.eyeShape-3];
      for (const eye of [white,pupil]) {
        setVector(eye.scale,x,y,1);
        set(eye.rotation,'z',side*tilt);
      }
    }
    if (look.browShape) {
      const brow = piece(frame,hair,.028,look.browShape === 3 ? .008 : .005,.004,white.position.x,eyeY+.023,-.096);
      brow.rotation.z = side*[0,0,.14,0,.37,-.29][look.browShape];
      if (look.browShape === 2) piece(frame,hair,.013,.004,.004,white.position.x,eyeY+.027,-.097);
    }
    if (look.glasses) {
      const width = look.glasses === 2 ? .040 : .036;
      const rim = look.glasses === 1 ? .002 : .004;
      for (const dy of [-.013,.013]) piece(frame,hair,width,rim,.006,white.position.x,eyeY+dy,-.104,'glasses');
      for (const dx of [-width/2,width/2]) piece(frame,hair,rim,.027,.006,white.position.x+dx,eyeY,-.104,'glasses');
      if (lens) piece(frame,lens,.033,.023,.004,white.position.x,eyeY,-.102,'glasses');
    }
    if (look.earrings) {
      piece(frame,metal,.011,look.earrings === 2 ? .024 : .009,.01,side*headWidth*.085,eyeY-.054,-.027,'earrings');
    }
  }
  if (look.glasses) piece(frame,hair,.033,.004,.006,0,eyeY+.002,-.104);
  if (look.blush) {
    const blush = material(look.blush === 1 ? 0xdd8b77 : 0xbd6268);
    for (const side of [-1,1]) piece(frame,blush,.025,.008,.003,side*.057,eyeY-.036,-.093);
  }
  if (look.freckles) {
    const freckles = look.freckles === 1 ? [.022,.033,.043] : [.039,.053,.062,.072];
    for (const side of [-1,1]) for (const [i,x] of freckles.entries()) {
      piece(frame,hair,.003,.003,.002,side*x,eyeY-.028-(i%2)*.006,-.096);
    }
  }
  const mouth = first('mouth');
  if (look.mouthShape >= 3) {
    setVector(mouth.scale,...EXTRA_MOUTHS[look.mouthShape-3],1);
    if (look.mouthShape === 3) for (const side of [-1,1]) {
      piece(frame,mouth.material,.011,.006,.006,side*.021,mouth.position.y+.005,-.092).rotation.z=side*.38;
    }
  }
  if (look.mustache) for (const side of [-1,1]) {
    piece(frame,hair,.024,.006,.008,side*.013,mouth.position.y+.015,-.097).rotation.z=side*look.mustache*.14;
  }
  if (look.hat) {
    const width = look.hat === 2 ? .242 : .194;
    piece(frame,trim,.181,.057,.180,0,1.784,.002,'hat');
    if (look.hat === 2 || look.hat === 4) piece(frame,cloth,width,.022,width,0,1.756,.003);
    else piece(frame,cloth,width,.017,.103,0,1.761,-.102);
    if (look.hat === 3) piece(frame,accentMaterial(),.025,.046,.016,0,1.788,-.091);
  }
  if (!look.hat && look.hairStyle < 6) {
    piece(frame,hair,.079,recipe.crown,.108,.043,1.749,.016,'crown-lock');
  }
  const torso = shirt.parent;
  const collar = first('shirt-collar');
  set(collar.scale,'x',recipe.collar/collar.geometry.parameters.width);
  for (const cuff of parts.get('sleeve-cuff')) {
    set(cuff.scale,'x',recipe.cuff/cuff.geometry.parameters.width);
    piece(cuff,trim,recipe.cuff+.005,.035,.112,0,-.100,0,'sleeve-edge');
  }
  piece(torso,trim,.377,recipe.hem,.236,0,.883+recipe.hem/2,0,'hem');
  const front = (mat,w,h,x,y) => piece(torso,mat,w,h,.018,x,y,-.126,'top');
  if (look.top === 1 || look.top === 4 || look.top === 9) front(accentMaterial(),.012,.435,0,1.16);
  if (look.top === 1 || look.top === 9) {
    for (const sleeve of parts.get('sleeve')) set(sleeve,'material',trim);
  }
  if (look.top === 2) for (const side of [-1,1]) {
    front(trim,.103,.44,side*.119,1.15);
    front(accentMaterial(),.067,.049,side*.119,1.08);
  }
  if (look.top === 3) front(accentMaterial(),.299,.058,0,1.245);
  if (look.top === 4) front(trim,.164,.044,0,1.43);
  if (look.top === 5) {
    piece(torso,trim,.196,.136,.103,0,1.402,.086);
    front(trim,.188,.104,0,1.046);
  }
  if (look.top === 6 || look.top === 8) {
    for (const y of [1.03,1.13,1.23,1.33]) front(trim,.328,.023,0,y);
    if (look.top === 6) for (const x of [-.12,-.04,.04,.12]) front(trim,.015,.409,x,1.18);
  }
  if (look.top === 7) {
    front(trim,.207,.322,0,1.103);
    front(accentMaterial(),.105,.058,0,1.016);
  }
  const pants = first('pelvis').material;
  if (look.bottoms) setColor(pants,PANTS_COLORS[look.bottoms]);
  for (const [index, leg] of parts.get('trouser-leg').entries()) {
    const outer = index ? 1 : -1;
    if (look.bottoms === 2) piece(leg,trim,.032,.119,.079,outer*.067,-.035,-.012,'bottoms');
    if (look.bottoms === 3 || look.bottoms === 4) piece(leg,accentMaterial(),.009,.32,.014,outer*.065,0,-.079);
  }
  if (look.bottoms === 5 || look.bottoms === 7) for (const cuff of parts.get('trouser-cuff')) {
    set(cuff,'material',head.material);
    if (look.bottoms === 5) piece(cuff,pants,.114,.20,.124,0,.088,0);
  }
  for (const shoe of parts.get('shoe')) {
    piece(shoe,material(recipe.sole),.128,.014,.255,0,-.034,0,'sole');
  }
  if (look.shoes) {
    setColor(first('shoe').material,SHOE_COLORS[look.shoes]);
    for (const shoe of parts.get('shoe')) {
      if (look.shoes === 2 || look.shoes === 6) piece(shoe,shoe.material,.116,.104,.114,0,.058,.044,'shoes');
      else piece(shoe,look.shoes === 5 ? shoe.material : trim,.117,.018,.213,0,-.026,-.004,'shoes');
      if ([1,3,4,6,7].includes(look.shoes)) {
        piece(shoe,accentMaterial(),.068,.006,.026,0,.043,-.026);
        if (look.shoes !== 3) piece(shoe,accentMaterial(),.066,.006,.01,0,.043,-.057);
      }
    }
  }
  if (look.backpack === 1) {
    piece(torso,trim,.264,.371,.118,0,1.19,.167,'backpack');
    piece(torso,cloth,.232,.088,.032,0,1.309,.230,'backpack-flap');
  }
  if (look.backpack === 2) {
    piece(torso,trim,.164,.174,.064,.145,1.013,-.141,'backpack');
    piece(torso,cloth,.022,.385,.013,.033,1.212,-.133,'backpack').rotation.z=.57;
  }
  if (look.backpack === 3) {
    piece(torso,trim,.228,.360,.147,0,1.19,.174,'backpack');
    piece(torso,accentMaterial(),.224,.063,.151,0,1.372,.178,'backpack');
    piece(torso,cloth,.025,.287,.018,0,1.213,.251,'backpack');
  }
  if (look.backpack === 1 || look.backpack === 3) for (const side of [-1,1]) {
    piece(torso,trim,.027,.302,.018,side*.116,1.245,-.123,'backpack-strap').rotation.z=side*.09;
    piece(torso,trim,.028,.030,.265,side*.116,1.418,.008,'backpack-strap');
  }
  // Keep each named base mesh in its original rig. Its own geometry and the
  // added pieces share one draw and shadow submission on that rigid joint.
  const groups = new Map();
  const baseHair = first('hair-cap');
  for (const mesh of meshes) {
    const target=mesh.parent===frame?baseHair:mesh.parent===torso?shirt:mesh.parent;
    if(!groups.has(target))groups.set(target,[]);
    groups.get(target).push(mesh);
  }
  const baseInverse=new THREE.Matrix4(), transform=new THREE.Matrix4();
  for (const [target, extras] of groups) {
    target.updateMatrix();
    baseInverse.copy(target.matrix).invert();
    const geometryParts=[];
    const baseColor=target.material.color;
    for(const part of [target,...extras]){
      part.updateMatrix();
      const geometry=part.geometry.clone();
      if(part!==target){
        transform.copy(part.matrix);
        if(part.parent!==target)transform.premultiply(baseInverse);
        geometry.applyMatrix4(transform);
      }
      const color=new Float32Array(geometry.attributes.position.count*3);
      const tint=part.material.color;
      for(let i=0;i<color.length;i+=3){
        color[i]=tint.r/baseColor.r;
        color[i+1]=tint.g/baseColor.g;
        color[i+2]=tint.b/baseColor.b;
      }
      geometry.setAttribute('color',new THREE.BufferAttribute(color,3));
      geometryParts.push(geometry);
    }
    const merged=mergeGeometries(geometryParts);
    for(const part of geometryParts)part.dispose();
    merged.parameters=target.geometry.parameters;
    const painted=target.material.clone();
    painted.vertexColors=true;
    materials.push(painted);
    set(target,'geometry',merged);
    set(target,'material',painted);
    restore.push(()=>merged.dispose());
  }
  for(const mesh of meshes){
    mesh.removeFromParent();
    mesh.geometry.dispose();
  }
  meshes.length=0;
  return {
    head:frame,
    dispose() {
      for (const undo of restore.reverse()) undo();
      for (const material of materials) material.dispose();
      meshes.length = restore.length = materials.length = 0;
    },
  };
}

export function createCharacterIdentityPreview({canvas, appearance, view = 'face',
  rendererFactory = options => new THREE.WebGLRenderer(options),
}) {
  const renderer = rendererFactory({canvas, alpha: true, antialias: true});
  const surfaces = createPixelPalette();
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1,1,1,-1,.1,10);
  const fill = new THREE.HemisphereLight(0xfff5e5,0x889aaf,1.5);
  const key = new THREE.DirectionalLight(0xffffff,1.55);
  key.position.set(-2,3,-4);
  scene.add(fill,key);
  const previewWindow = canvas.ownerDocument.defaultView;
  const bounds = new THREE.Box3(), partBounds = new THREE.Box3(), center = new THREE.Vector3();
  let person, head, decorations, angle = 0, action = 'idle', frame, pixelRatio, width, height;

  function removePerson() {
    if (!person) return;
    decorations?.dispose();
    decorations = null;
    const materials = new Set();
    person.root.traverse(mesh => {
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      materials.add(mesh.material);
    });
    for (const material of materials) material.dispose();
    scene.remove(person.root);
  }

  function resize() {
    if (!(canvas.clientWidth > 0 && canvas.clientHeight > 0)) return;
    const ratio = Math.min(2, previewWindow.devicePixelRatio || 1);
    if (canvas.clientWidth !== width || canvas.clientHeight !== height || ratio !== pixelRatio) {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      pixelRatio = ratio;
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width,height,false);
    }
    person.root.rotation.y = THREE.MathUtils.degToRad(angle);
    person.root.updateMatrixWorld(true);
    bounds.makeEmpty();
    (view === 'face' ? head : person.root).traverseVisible(part => {
      if (!part.isMesh) return;
      if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
      bounds.union(partBounds.copy(part.geometry.boundingBox).applyMatrix4(part.matrixWorld));
    });
    bounds.getCenter(center);
    const aspect = width/height;
    const halfHeight = view === 'face'
      ? Math.max(.186,(bounds.max.y-bounds.min.y)/2+.025,.18/aspect)
      : Math.max(1.02,.50/aspect);
    camera.left = -halfHeight*aspect;
    camera.right = halfHeight*aspect;
    camera.bottom = -halfHeight;
    camera.top = halfHeight;
    camera.position.set(view === 'full' ? .43 : 0,center.y+.035,-3);
    camera.lookAt(0,center.y,0);
    camera.updateProjectionMatrix();
    renderer.render(scene,camera);
  }

  function animate(time) {
    frame = undefined;
    if (action === 'idle') return;
    const run = action === 'run';
    const mode = run ? 'walk' : action === 'ride' ? 'bike' : action;
    person.pose({mode, run, speed:run?4.2:mode==='walk'?1.7:0, polish: true, phase: time*(run ? .013 : .007),
      reducedMotion:previewWindow.matchMedia?.('(prefers-reduced-motion: reduce)').matches});
    resize();
    frame = previewWindow.requestAnimationFrame(animate);
  }

  function setAppearance(value) {
    removePerson();
    const look = normalizeCharacterIdentityV2(value);
    person = makeBlockPerson({
      surfaces,
      playerAppearance: look,
      appearance: {bag: 0},
    });
    decorations = applyCharacterV2Decorations(person.root,look);
    head = decorations.head;
    scene.add(person.root);
    resize();
  }

  function dispose() {
    if (frame !== undefined) previewWindow.cancelAnimationFrame(frame);
    removePerson();
    person = null;
    surfaces.dispose();
    renderer.dispose();
  }
  try {
    setAppearance(appearance);
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    setAppearance, resize, dispose,
    setView(value) { view = value; resize(); },
    setAngle(value) { angle = value; resize(); },
    setAction(value) {
      action = value;
      if (frame !== undefined) previewWindow.cancelAnimationFrame(frame);
      frame = undefined;
      if (action === 'idle') {
        person.pose();
        resize();
      } else {
        frame = previewWindow.requestAnimationFrame(animate);
      }
    },
  };
}
