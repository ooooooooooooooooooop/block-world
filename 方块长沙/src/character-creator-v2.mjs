import {decodePlayerAppearance, PLAYER_APPEARANCE_OPTIONS} from './player-appearance.mjs';
import * as THREE from 'three';
import {CHARACTER_BODY, CHARACTER_REFERENCE_EYE_Y, makeBlockPerson} from './character.mjs';
import {boxSurfaceUV, createPixelPalette} from './pixel-surfaces.mjs';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';
import {peopleVisual} from './shared-people-visuals.mjs';
import {BODY_MORPH_DEFAULTS, CHARACTER_COLOR_SLOTS, CHARACTER_EXTENSION_KEYS, normalizeCharacterExtensions,
  decodeDecalPixels, encodeDecalPixels} from './character-freedom.mjs';
import {MOVE_SPEED, RUN_SPEED} from './motion.mjs';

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
const ENUM_COLOR_SLOTS = {skinTone:'skin',hairColor:'hair',irisColor:'iris',shirtColor:'shirt'};

export function validateCharacterNickname(raw) {
  if (typeof raw === 'string' && !raw.trim()) return {ok: false, code: 'NICKNAME_REQUIRED'};
  if (typeof raw !== 'string' || /[\p{Cc}\p{Cf}]/u.test(raw)) {
    return {ok: false, code: 'NICKNAME_CHARACTERS'};
  }
  const value = raw.trim();
  if ([...value].length > 12) return {ok: false, code: 'NICKNAME_TOO_LONG'};
  if (!/^[\p{L}\p{N}]+(?:[ _·-][\p{L}\p{N}]+)*$/u.test(value)) {
    return {ok: false, code: 'NICKNAME_CHARACTERS'};
  }
  return {ok: true, value};
}

function validChoice(options, value) {
  return Number.isInteger(value) && value >= 0 && value < options.length;
}

export function normalizeCharacterIdentityV2(raw, {onInvalidExtension = error=>console.warn(error.message)} = {}) {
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
  const eyeStyle = Object.getOwnPropertyDescriptor(raw,'eyeStyle')?.value;
  if(validChoice(CHARACTER_V2_OPTIONS.eyeShape,eyeStyle)){
    identity.eyeStyle=eyeStyle;
    if(!Object.hasOwn(raw,'eyeShape'))identity.eyeShape=eyeStyle;
  }
  return {...identity,...normalizeCharacterExtensions(raw,{strict:false,onInvalid:onInvalidExtension})};
}

export function sameCharacterVisual(a,b,{ignoreDecal=false}={}){
  return [...Object.keys(CHARACTER_V2_OPTIONS),...CHARACTER_EXTENSION_KEYS]
    .every(field=>ignoreDecal&&field==='pixelDecal'||JSON.stringify(a[field])===JSON.stringify(b[field]));
}

export function createCharacterCreationSession({initial, isNewSave = true, view = 'face', angle = 0} = {}) {
  const original = normalizeCharacterIdentityV2(initial);
  let identity = original, transaction, action = 'idle';
  const past = [], future = [];
  const faceLocked = isNewSave === false;
  const isLocked = field => faceLocked && (FACE_FIELDS.has(field) ||
    ['skin','iris','customColors.skin','customColors.iris','nickname'].includes(field));
  const equal = (a,b) => JSON.stringify(a)===JSON.stringify(b);

  function remember(previous) {
    if(equal(previous,identity))return false;
    past.push(previous);
    if(past.length>64)past.shift();
    future.length=0;
    return true;
  }

  function updateEdit(patch) {
    if(!patch||typeof patch!=='object'||Array.isArray(patch))return {ok:false,code:'INVALID_OPTION'};
    const next={...identity};
    for(const [field,value] of Object.entries(patch)){
      if(field==='nickname'&&isLocked(field)&&value!==identity.nickname)return {ok:false,code:'NICKNAME_LOCKED_AFTER_CREATION'};
      if(Object.hasOwn(CHARACTER_V2_OPTIONS,field)){
        if(!validChoice(CHARACTER_V2_OPTIONS[field],value))return {ok:false,code:'INVALID_OPTION'};
        if(isLocked(field)&&value!==identity[field])return {ok:false,code:'FACE_LOCKED_AFTER_CREATION'};
        next[field]=value||0;
      }else if(CHARACTER_EXTENSION_KEYS.includes(field)||field==='nickname'){
        if(value===null)delete next[field];
        else if(field==='bodyMorph'||field==='customColors'){
          if(!value||typeof value!=='object'||
            ![Object.prototype,null].includes(Object.getPrototypeOf(value)))return {ok:false,code:'INVALID_OPTION'};
          const merged={...next[field]};
          for(const slot of Reflect.ownKeys(value)){
            const descriptor=Object.getOwnPropertyDescriptor(value,slot);
            const known=field==='bodyMorph'?Object.hasOwn(BODY_MORPH_DEFAULTS,slot):CHARACTER_COLOR_SLOTS.includes(slot);
            if(!Object.hasOwn(descriptor,'value')||!known){
              return {ok:false,code:'INVALID_OPTION'};
            }
            if(descriptor.value===null)delete merged[slot];
            else merged[slot]=descriptor.value;
          }
          next[field]=merged;
        }else next[field]=value;
      }else return {ok:false,code:'UNKNOWN_OPTION'};
    }
    try{
      Object.assign(next,normalizeCharacterExtensions(next));
      if(faceLocked&&['skin','iris'].some(slot=>next.customColors?.[slot]!==identity.customColors?.[slot])){
        return {ok:false,code:'FACE_LOCKED_AFTER_CREATION'};
      }
      const previous=identity;
      identity=normalizeCharacterIdentityV2(next);
      const changed=transaction?!equal(previous,identity):remember(previous);
      return {ok:true,changed};
    }catch{
      return {ok:false,code:'INVALID_OPTION'};
    }
  }

  function setOption(field,value){
    const slot=ENUM_COLOR_SLOTS[field];
    if(slot&&Object.hasOwn(identity.customColors??{},slot)){
      if(isLocked(slot))return {ok:false,code:'FACE_LOCKED_AFTER_CREATION'};
      return updateEdit({[field]:value,customColors:{[slot]:null}});
    }
    return updateEdit({[field]:value});
  }

  const session={
    get identity() { return structuredClone(identity); },
    get preview() { return {angle,view,action}; },
    get canUndo() { return past.length>0; },
    get canRedo() { return future.length>0; },
    isLocked,
    beginEdit() {
      if(transaction)return false;
      transaction=identity;
      return true;
    },
    updateEdit,
    endEdit({cancel = false} = {}) {
      if(!transaction)return {ok:true,changed:false};
      const previous=transaction;
      transaction=undefined;
      if(cancel){identity=previous;return {ok:true,changed:false};}
      return {ok:true,changed:remember(previous)};
    },
    setOption,
    setNickname(value) {
      const result=validateCharacterNickname(value);
      return result.ok?updateEdit({nickname:result.value}):result;
    },
    clearNickname: () => updateEdit({nickname:''}),
    applyPreset(id) {
      const preset=CHARACTER_STYLE_PRESETS.find(entry=>entry.id===id);
      return preset?updateEdit(preset.appearance):{ok:false,code:'UNKNOWN_PRESET'};
    },
    resetOption(field) {
      const [group,slot]=field.split('.');
      if(slot&&['bodyMorph','customColors'].includes(group)){
        return updateEdit({[group]:{[slot]:original[group]?.[slot]??null}});
      }
      if(!Object.hasOwn(original,field)&&!CHARACTER_EXTENSION_KEYS.includes(field))return {ok:false,code:'UNKNOWN_OPTION'};
      const colorSlot=ENUM_COLOR_SLOTS[field];
      if(colorSlot){
        return updateEdit({[field]:original[field],customColors:{[colorSlot]:original.customColors?.[colorSlot]??null}});
      }
      return updateEdit({[field]:original[field]??null});
    },
    undo() {
      if(transaction||!past.length)return false;
      future.push(identity);
      identity=past.pop();
      return true;
    },
    redo() {
      if(transaction||!future.length)return false;
      past.push(identity);
      identity=future.pop();
      return true;
    },
    setAngle(value) {
      if(!Number.isFinite(value))return false;
      angle=((value%360)+360)%360;
      return true;
    },
    setView(value) {
      if(!['face','full','chest'].includes(value))return false;
      view=value;
      return true;
    },
    setAction(value) {
      if(!CHARACTER_PREVIEW_ACTIONS.includes(value))return false;
      action=value;
      return true;
    },
  };
  session.setAngle(angle);
  if(!session.setView(view))view='face';
  return session;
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
  const body=root.userData.characterBody;
  body?.restore();
  const parts = new Map();
  root.traverse(mesh => {
    if (!mesh.isMesh) return;
    if (!parts.has(mesh.name)) parts.set(mesh.name, []);
    parts.get(mesh.name).push(mesh);
  });
  const first = name => parts.get(name)?.[0];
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
    target.color.set(color);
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
  if (look.faceShape) {
    setVector(head.scale,headWidth,headHeight,1);
    set(head.position,'y',head.position.y+(1-headHeight)*CHARACTER_BODY.headHeight/2);
  }
  if (look.skinTone >= 6) setColor(head.material,EXTRA_SKINS[look.skinTone-6]);
  const hair = first('hair-cap').material;
  if (look.hairColor >= 6) setColor(hair,EXTRA_HAIR_COLORS[look.hairColor-6]);
  if (look.hairStyle >= 6) {
    for (const mesh of frame.children) {
      if (mesh.material === hair && mesh.name !== 'hair-cap') set(mesh,'visible',false);
    }
    if (look.hairStyle === 14) set(first('hair-cap').scale,'x',.84);
    for (const [w,h,d,x,y,z] of HAIR_CUTS[look.hairStyle-6]) {
      piece(frame,hair,w,h,d,x,1.61+y,z,`hair-${look.hairStyle}`);
    }
  }
  const dye=look.customColors??{};
  for(const [slot,mat] of Object.entries({skin:head.material,hair,shirt:cloth,trim})){
    if(dye[slot])setColor(mat,dye[slot]);
  }
  if(look.hairStyle===10){
    for(const [w,h,d,x,y,z] of [
      [.066,.052,.076,-.073,.118,-.064],[.075,.057,.087,.044,.152,-.056],
      [.073,.075,.086,.078,.108,-.007],[.074,.058,.074,-.089,.074,.028],
      [.076,.066,.08,.065,.132,.061],[.074,.062,.091,-.035,.158,.055],
    ]){
      piece(frame,hair,w,h,d,x,1.61+y,z,'curl');
    }
  }
  if(look.hairStyle===11){
    const crest=material(hair.color.clone().lerp(new THREE.Color(0xa5d69a),.40));
    for(const [x,h,z] of [[-.061,.042,-.043],[-.013,.056,-.029],[.039,.041,-.019]]){
      piece(frame,crest,.028,h,.040,x,1.795,z,'crest');
    }
  }
  const hatCloth=dye.hat?material(dye.hat):cloth;
  const hatTrim=dye.hat?hatCloth:trim;
  const bagCloth=dye.bag?material(dye.bag):cloth;
  const bagTrim=dye.bag?bagCloth:trim;
  const cheek = material(head.material.color.clone().lerp(new THREE.Color(0xe5977b),.14));
  for(const side of [-1,1]){
    piece(frame,cheek,.033,.046,.014,side*.069,1.565,-.086,'cheek');
    piece(frame,head.material,.023,.050,.037,side*.083,1.583,.009,'ear');
  }
  if(look.hairColor===10){
    const grey=material(hair.color.clone().lerp(new THREE.Color(0xb6aaa0),.55));
    for(const side of [-1,1])piece(frame,grey,.017,.045,.086,side*.081,1.665,-.011,'grey-temple');
  }
  const faceInk = dye.iris||look.irisColor ? material(dye.iris??IRIS_COLORS[look.irisColor]) : null;
  const eyeY = CHARACTER_REFERENCE_EYE_Y;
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
      piece(frame,metal,.011,look.earrings === 2 ? .024 : .009,.01,side*Math.max(.081,headWidth*.085),eyeY-.054,-.027,'earrings');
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
    piece(frame,hatTrim,.181,.057,.180,0,1.784,.002,'hat');
    if (look.hat === 2 || look.hat === 4) piece(frame,hatCloth,width,.022,width,0,1.756,.003);
    else piece(frame,hatCloth,width,.017,.103,0,1.761,-.102);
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
  if (look.top === 1 || look.top === 4 || look.top === 9){
    front(accentMaterial(),.012,.435,0,1.16);
    for(const side of [-1,1]){
      front(trim,.077,.12,side*.114,1.057);
      front(accentMaterial(),.050,.009,side*.114,1.095);
    }
  }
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
  if (dye.bottoms||look.bottoms) setColor(pants,dye.bottoms??PANTS_COLORS[look.bottoms]);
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
  if(dye.shoes||look.shoes)setColor(first('shoe').material,dye.shoes??SHOE_COLORS[look.shoes]);
  if (look.shoes) {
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
    piece(torso,bagTrim,.264,.371,.118,0,1.19,.167,'backpack');
    piece(torso,bagCloth,.232,.088,.032,0,1.309,.230,'backpack-flap');
  }
  if (look.backpack === 2) {
    piece(torso,bagTrim,.164,.174,.064,.145,1.013,-.141,'backpack');
    piece(torso,bagCloth,.022,.385,.013,.033,1.212,-.133,'backpack').rotation.z=.57;
  }
  if (look.backpack === 3) {
    piece(torso,bagTrim,.228,.360,.147,0,1.19,.174,'backpack');
    piece(torso,accentMaterial(),.224,.063,.151,0,1.372,.178,'backpack');
    piece(torso,bagCloth,.025,.287,.018,0,1.213,.251,'backpack');
  }
  if (look.backpack === 1 || look.backpack === 3) for (const side of [-1,1]) {
    piece(torso,bagTrim,.027,.302,.018,side*.116,1.245,-.123,'backpack-strap').rotation.z=side*.09;
    piece(torso,bagTrim,.028,.030,.265,side*.116,1.418,.008,'backpack-strap');
  }
  // Keep each named base mesh in its original rig. Its own geometry and the
  // added pieces share one draw and shadow submission on that rigid joint.
  // Keep the shirt detail below the print when it occupies the printable area.
  // This keeps the print near the fabric even for the shortest torso.
  if(look.pixelDecal){
    for(const part of [first('shirt-button'),first('shirt-pocket')])if(part)set(part,'visible',false);
    for(const mesh of [...meshes]){
      if(mesh.name!=='appearance-v2-top')continue;
      const {width,height}=mesh.geometry.parameters;
      if(Math.abs(mesh.position.x)<width/2+.105 && Math.abs(mesh.position.y-1.219)<height/2+.14){
        mesh.removeFromParent();
        mesh.geometry.dispose();
        meshes.splice(meshes.indexOf(mesh),1);
      }
    }
  }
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
        color[i]=tint.r;
        color[i+1]=tint.g;
        color[i+2]=tint.b;
      }
      geometry.setAttribute('color',new THREE.BufferAttribute(color,3));
      geometryParts.push(geometry);
    }
    const merged=mergeGeometries(geometryParts);
    for(const part of geometryParts)part.dispose();
    merged.parameters=target.geometry.parameters;
    const painted=target.material.clone();
    painted.vertexColors=true;
    if(target===shirt&&!dye.shirt){
      // Older callers inspect the named shirt's material color. The vertex
      // colors already include it, so use a white diffuse multiplier.
      painted.onBeforeCompile=shader=>{
        shader.fragmentShader=shader.fragmentShader.replace(
          'vec4 diffuseColor = vec4( diffuse, opacity );','vec4 diffuseColor = vec4( vec3( 1.0 ), opacity );');
      };
    }else painted.color.setRGB(1,1,1);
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
  body?.apply();
  if(body?.decal){
    const metrics=body.metrics();
    body.decal.position({...metrics,strapGap:look.backpack===1||look.backpack===3?.184*metrics.chestWidth/.374:Infinity});
    body.decal.update(look.pixelDecal?decodeDecalPixels(look.pixelDecal.rgba):null);
  }
  let disposed=false;
  return {
    head:frame,
    dispose({keepDecal=false}={}) {
      if(disposed)return;
      disposed=true;
      if(!keepDecal)body?.decal?.dispose();
      body?.restore();
      for (const undo of restore.reverse()) undo();
      for (const material of materials) material.dispose();
      meshes.length = restore.length = materials.length = 0;
      body?.apply();
    },
  };
}

function previewGroundShadow() {
  const size=64, alpha=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const i=(y*size+x)*4;
    const radius=Math.hypot((x+.5)/size*2-1,(y+.5)/size*2-1);
    alpha[i+3]=Math.round(255*Math.max(0,1-radius)**1.65);
  }
  const map=new THREE.DataTexture(alpha,size,size);
  map.magFilter=map.minFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  const material=new THREE.MeshBasicMaterial({map,transparent:true,opacity:.30,depthWrite:false});
  const mesh=new THREE.Mesh(new THREE.PlaneGeometry(1,.48),material);
  mesh.name='turntable-contact-shadow';
  mesh.rotation.x=-Math.PI/2;
  mesh.position.y=.002;
  return mesh;
}

export function createCharacterIdentityPreview({canvas, appearance, view = 'face', angle = 0,
  rendererFactory = options => new THREE.WebGLRenderer(options), canvasFactory,
}) {
  const renderer = rendererFactory({canvas, alpha: true, antialias: true});
  const surfaces = createPixelPalette();
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1,1,1,-1,.1,10);
  scene.add(new THREE.HemisphereLight(0xfff4e6,0x64708b,.72));
  for(const [color,intensity,x,y,z] of [
    [0xffe2c1,2.05,-2.6,3.8,-3.2],[0xbed8ff,.58,2.8,1.8,-1.6],[0xdbedff,1.55,1.6,3,2.5],
  ]){
    const light=new THREE.DirectionalLight(color,intensity);
    light.position.set(x,y,z);
    light.target.position.y=1.1;
    scene.add(light,light.target);
  }
  const shadow=previewGroundShadow();
  scene.add(shadow);
  const previewWindow = canvas.ownerDocument.defaultView;
  const reducedMotion=()=>Boolean(previewWindow.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const bounds=new THREE.Box3(), local=new THREE.Box3(), point=new THREE.Vector3(), center=new THREE.Vector3();
  const cameraSpace=new THREE.Matrix4();
  camera.position.set(0,.32,-3.2);
  camera.lookAt(0,0,0);
  camera.updateMatrixWorld();
  cameraSpace.copy(camera.matrixWorldInverse);
  let person, look, decorations, action='idle', frame, pixelRatio, width, height, observer;
  let elapsed=0, lastTime, needsFrame=true, disposed=false;

  function trialPose(phase) {
    const run=action==='run';
    const mode=run?'walk':action==='ride'?'bike':action;
    person.pose({mode,run,phase,polish:true,turntable:true,
      speed:run?RUN_SPEED:mode==='walk'?MOVE_SPEED:0,reducedMotion:reducedMotion()});
  }

  function measure() {
    const selection=view==='face'?decorations.head:view==='chest'?person.root.getObjectByName('shirt-body'):person.root;
    bounds.makeEmpty();
    const sampleCount=action==='idle'?1:16;
    for(let index=0;index<sampleCount;index++){
      trialPose(index*2*Math.PI/sampleCount);
      person.root.updateMatrixWorld(true);
      selection.traverseVisible(part=>{
        if(!part.isMesh)return;
        if(!part.geometry.boundingBox)part.geometry.computeBoundingBox();
        local.copy(part.geometry.boundingBox);
        if(view==='chest'){
          const {width,height,depth}=part.geometry.parameters;
          local.min.set(-width/2,-height/2,-depth/2);
          local.max.set(width/2,height/2,depth/2);
        }
        for(const x of [local.min.x,local.max.x])for(const y of [local.min.y,local.max.y])for(const z of [local.min.z,local.max.z]){
          bounds.expandByPoint(point.set(x,y,z).applyMatrix4(part.matrixWorld).applyMatrix4(cameraSpace));
        }
      });
    }
    bounds.getCenter(center);
    center.z=0;
    center.applyQuaternion(camera.quaternion);
    trialPose(elapsed);
    needsFrame=false;
  }

  function resize() {
    if(disposed||!person||!(canvas.clientWidth>0&&canvas.clientHeight>0))return;
    const ratio=Math.min(2,previewWindow.devicePixelRatio||1);
    if(canvas.clientWidth!==width||canvas.clientHeight!==height||ratio!==pixelRatio){
      width=canvas.clientWidth;
      height=canvas.clientHeight;
      pixelRatio=ratio;
      renderer.setPixelRatio(pixelRatio);
      renderer.setSize(width,height,false);
    }
    person.root.rotation.y=THREE.MathUtils.degToRad(angle);
    if(needsFrame)measure();
    const aspect=width/height;
    const halfHeight=Math.max((bounds.max.y-bounds.min.y)/2,(bounds.max.x-bounds.min.x)/(2*aspect))/.84;
    camera.left=-halfHeight*aspect;
    camera.right=halfHeight*aspect;
    camera.bottom=-halfHeight;
    camera.top=halfHeight;
    camera.position.copy(center).add(point.set(0,.32,-3.2));
    camera.updateProjectionMatrix();
    shadow.visible=view==='full';
    shadow.scale.x=person.root.userData.characterBody.metrics().legX*4+.25;
    renderer.render(scene,camera);
  }

  function animate(time) {
    frame=undefined;
    if(action==='idle'||reducedMotion()||disposed)return;
    const dt=lastTime===undefined?0:Math.min(.05,(time-lastTime)/1000);
    lastTime=time;
    elapsed+=action==='run'?person.advanceGait(dt*RUN_SPEED,RUN_SPEED,true):
      action==='walk'?person.advanceGait(dt*MOVE_SPEED,MOVE_SPEED):dt*6;
    trialPose(elapsed);
    resize();
    frame = previewWindow.requestAnimationFrame(animate);
  }

  function setAppearance(value) {
    if(disposed)return;
    const next=normalizeCharacterIdentityV2(value);
    if(look&&sameCharacterVisual(look,next)){look=next;return;}
    const decalOnly=look&&sameCharacterVisual(look,next,{ignoreDecal:true})&&Boolean(look.pixelDecal)===Boolean(next.pixelDecal);
    if(decalOnly){
      updateDecal(next.pixelDecal?decodeDecalPixels(next.pixelDecal.rgba):null);
      look=next;
      return;
    }
    if(!person){
      person=makeBlockPerson({surfaces,playerAppearance:next,appearance:{bag:0},canvasFactory});
      scene.add(person.root);
    }else{
      decorations?.dispose({keepDecal:true});
      person.setPlayerAppearance(next);
    }
    decorations=applyCharacterV2Decorations(person.root,next);
    look=next;
    needsFrame=true;
    resize();
  }

  function updateDecal(bytes) {
    if(disposed)return;
    const artwork=bytes?encodeDecalPixels(bytes):null;
    if(Boolean(artwork)!==Boolean(look.pixelDecal)){
      const next={...look};
      if(artwork)next.pixelDecal=artwork;
      else delete next.pixelDecal;
      setAppearance(next);
    }else{
      person.root.userData.characterBody.decal.update(bytes);
      if(artwork)look={...look,pixelDecal:artwork};
      resize();
    }
  }

  function dispose() {
    if(disposed)return;
    disposed=true;
    if(frame!==undefined)previewWindow.cancelAnimationFrame(frame);
    observer?.disconnect();
    canvas.removeEventListener?.('webglcontextlost',dispose);
    decorations?.dispose();
    if(person){
      person.root.userData.characterBody.decal.dispose();
      const materials=new Set();
      person.root.traverse(mesh=>{
        if(!mesh.isMesh)return;
        mesh.geometry.dispose();
        materials.add(mesh.material);
      });
      for(const material of materials)material.dispose();
      person.root.removeFromParent();
    }
    shadow.geometry.dispose();
    shadow.material.map.dispose();
    shadow.material.dispose();
    surfaces.dispose();
    renderer.dispose();
  }
  try {
    setAppearance(appearance);
    if(previewWindow.ResizeObserver){
      observer=new previewWindow.ResizeObserver(resize);
      observer.observe(canvas);
    }
    canvas.addEventListener?.('webglcontextlost',dispose);
  }catch(error){
    dispose();
    throw error;
  }
  return {
    setAppearance, resize, dispose, updateDecal,
    setView(value) {
      if(!['face','full','chest'].includes(value))return;
      view=value;
      needsFrame=true;
      resize();
    },
    setAngle(value) {
      if(!Number.isFinite(value))return;
      angle=value;
      needsFrame=true;
      resize();
    },
    setAction(value) {
      if(disposed||!CHARACTER_PREVIEW_ACTIONS.includes(value))return;
      action=value;
      if (frame !== undefined) previewWindow.cancelAnimationFrame(frame);
      frame=lastTime=undefined;
      elapsed=0;
      needsFrame=true;
      trialPose(0);
      resize();
      if(action!=='idle'&&!reducedMotion()) {
        frame = previewWindow.requestAnimationFrame(animate);
      }
    },
  };
}
