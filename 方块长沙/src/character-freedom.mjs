export const BODY_MORPH_DEFAULTS = Object.freeze({height:174, build:0, shoulders:0, head:0, legs:0});
export const CHARACTER_COLOR_SLOTS = Object.freeze(['skin','hair','iris','shirt','trim','bottoms','shoes','hat','bag']);
export const CHARACTER_EXTENSION_KEYS = Object.freeze(['bodyMorph','customColors','pixelDecal']);
export const CHARACTER_EXTENSION_BUDGET = 3072;
export const DECAL_SIZE = 16;
const PIXEL_BYTES = DECAL_SIZE ** 2 * 4;
const encoder = new TextEncoder();

function invalid(field) {
  throw new TypeError(`Invalid character extension: ${field}`);
}

function readOwn(record, key, optional = false) {
  const descriptor = Object.getOwnPropertyDescriptor(record,key);
  if (!descriptor && optional && !(key in record)) return undefined;
  if (!descriptor || !Object.hasOwn(descriptor,'value') || descriptor.value === undefined) invalid(key);
  return descriptor.value;
}

function fields(record, allowed, name) {
  if (!record || typeof record !== 'object' ||
      ![Object.prototype,null].includes(Object.getPrototypeOf(record))) invalid(name);
  const keys = Reflect.ownKeys(record);
  if (keys.length > allowed.length || keys.some(key => !allowed.includes(key))) invalid(name);
  return allowed.filter(key => key in record).map(key => [key,readOwn(record,key)]);
}

function bodyMorph(source) {
  return Object.fromEntries(fields(source,Object.keys(BODY_MORPH_DEFAULTS),'bodyMorph').filter(([axis,value]) => {
    const min = axis === 'height' ? 145 : -100;
    const max = axis === 'height' ? 205 : 100;
    if (!Number.isInteger(value) || value < min || value > max) invalid(axis);
    return value !== BODY_MORPH_DEFAULTS[axis];
  }));
}

function customColors(source) {
  return Object.fromEntries(fields(source,CHARACTER_COLOR_SLOTS,'customColors').map(([slot,value]) => {
    if (typeof value !== 'string' || value.length !== 7 || !/^#[0-9a-f]{6}$/i.test(value)) invalid(slot);
    return [slot,value.toUpperCase()];
  }));
}

export function encodeDecalPixels(bytes) {
  if (!(bytes instanceof Uint8Array || bytes instanceof Uint8ClampedArray) || bytes.length !== PIXEL_BYTES) invalid('rgba');
  let rgba = '', hasInk = false;
  for (let i = 0; i < bytes.length; i += 4) {
    const alpha = bytes[i+3];
    if (alpha !== 0 && alpha !== 255) invalid('alpha');
    hasInk ||= alpha === 255;
    rgba += alpha === 0 ? '00000000' : Array.from(bytes.subarray(i,i+4), byte => byte.toString(16).padStart(2,'0')).join('');
  }
  return hasInk ? {v:1,slot:'chest',rgba:rgba.toUpperCase()} : null;
}

export function decodeDecalPixels(rgba) {
  if (typeof rgba !== 'string' || rgba.length !== PIXEL_BYTES * 2 || !/^[0-9a-f]+$/i.test(rgba)) invalid('rgba');
  const bytes = new Uint8ClampedArray(PIXEL_BYTES);
  for (let i = 0; i < bytes.length; i += 1) {
    const value = Number.parseInt(rgba.slice(i*2,i*2+2),16);
    if (i % 4 === 3 && value !== 0 && value !== 255) invalid('alpha');
    bytes[i] = value;
  }
  return bytes;
}

function pixelDecal(source) {
  const {v,slot,rgba} = Object.fromEntries(fields(source,['v','slot','rgba'],'pixelDecal'));
  if (v !== 1 || slot !== 'chest') invalid('pixelDecal');
  return encodeDecalPixels(decodeDecalPixels(rgba));
}

export function normalizeCharacterExtensions(source, {strict = true, onInvalid} = {}) {
  if (!source || typeof source !== 'object') return {};
  const result = {};
  for (const [key, normalize] of Object.entries({bodyMorph,customColors,pixelDecal})) {
    try {
      const value = readOwn(source,key,true);
      if (value === undefined) continue;
      const canonical = normalize(value);
      if (canonical && Object.keys(canonical).length) result[key] = canonical;
    } catch (error) {
      if (strict) throw error;
      onInvalid?.(error);
    }
  }
  if (encoder.encode(JSON.stringify(result)).length > CHARACTER_EXTENSION_BUDGET) invalid('budget');
  return result;
}

export function sameCharacterExtensions(a,b) {
  return JSON.stringify(normalizeCharacterExtensions(a)) === JSON.stringify(normalizeCharacterExtensions(b));
}

export function resolveBodyMetrics(morph = {}) {
  const {height,build,shoulders,head,legs} = {...BODY_MORPH_DEFAULTS,...bodyMorph(morph)};
  const crownY = height/100, s = crownY/1.74;
  const b = build/100, w = shoulders/100, h = head/100, l = legs/100;
  const headScale = s*(1+.24*h);
  const headWidth = .302*headScale, headHeight = .322*headScale, headDepth = .298*headScale;
  const hipY = crownY*(.48+.055*l), ankleY = .09;
  const thigh = (hipY-ankleY)*(.385/.75), shin = hipY-ankleY-thigh;
  const chestWidth = .430*s*(1+.20*b+.15*w), chestDepth = .295*s*(1+.32*b);
  const sleeveWidth = .146*s*(1+.20*b), sleeveDepth = .176*s*(1+.20*b);
  const shoulderX = (chestWidth+sleeveWidth)/2-.047*s;
  const shoulderY = crownY-headHeight-.055*s;
  const hemY = hipY+.035*s, collarY = shoulderY+.025*s;
  const legWidth = .161*s*(1+.22*b);
  return {
    crownY, s, headWidth, headHeight, headDepth, hipY, ankleY, thigh, shin,
    chestWidth, chestDepth, hemY, collarY, sleeveWidth, sleeveDepth, shoulderX, shoulderY,
    pelvisWidth:.352*s*(1+.23*b), pelvisDepth:chestDepth*(1+.14*Math.max(0,b)), pelvisHeight:.12*s,
    legWidth, legDepth:.202*s*(1+.22*b), legX:(legWidth+.024*s)/2,
    upperArm:.265*s, forearm:.305*s, palmWidth:.095*s*(1+.20*b),
    eyeY:crownY-headHeight*(1.74-1.611)/.26,
  };
}
