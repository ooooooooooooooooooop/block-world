import * as THREE from 'three';

export const LUT_SIZE = 32;
export const TONE_MAPPINGS = Object.freeze({
  agx: THREE.AgXToneMapping, aces: THREE.ACESFilmicToneMapping, neutral: THREE.NeutralToneMapping,
});

// The cube maps display-linear sRGB to display-linear sRGB. The GPU's
// output transform applies the sRGB transfer function after grading.
const presets = {
  morning: {lift:[0,.002,.004], gamma:1.025, gain:[1.025,1,.974], saturation:1.12, hue:-2, cool:.013, warm:.022},
  day: {lift:[0,0,0], gamma:1, gain:[1,1,.994], saturation:1.025, hue:0, cool:.004, warm:.007},
  sunset: {lift:[.002,0,.003], gamma:1.025, gain:[1.038,.996,.953], saturation:1.09, hue:2, cool:.012, warm:.031},
  night: {lift:[0,0,.001], gamma:.986, gain:[.975,1,1.035], saturation:1.09, hue:-2, cool:.022, warm:.010},
  'rain-night': {lift:[0,0,.002], gamma:.975, gain:[1.016,.983,1.048], saturation:1.15, hue:-3, cool:.030, warm:.006},
};
const {clamp, smoothstep, lerp} = THREE.MathUtils;
const luma = [.2126,.7152,.0722];

export function makeColorLut(name, overrideRecipe = null) {
  const recipe = overrideRecipe ?? (Object.hasOwn(presets,name) && presets[name]);
  if (!recipe) throw new RangeError(`Unknown colour grade: ${name}`);
  const data = new Uint16Array(LUT_SIZE ** 3 * 4);
  const angle = THREE.MathUtils.degToRad(recipe.hue);
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const input = [0,0,0], color = [0,0,0];
  for (let b=0, offset=0; b<LUT_SIZE; b++) {
    for (let g=0; g<LUT_SIZE; g++) {
      for (let r=0; r<LUT_SIZE; r++) {
        input[0]=r/(LUT_SIZE-1); input[1]=g/(LUT_SIZE-1); input[2]=b/(LUT_SIZE-1);
        for (let c=0;c<3;c++) {
          color[c] = (input[c]+recipe.lift[c]*(1-input[c])) ** (1/recipe.gamma) * recipe.gain[c];
        }
        const y = color[0]*luma[0]+color[1]*luma[1]+color[2]*luma[2];
        // Rotate the two chroma coordinates around fixed Rec.709 luma.
        const u=color[2]-y, v=color[0]-y;
        const blue=(cos*u-sin*v)*recipe.saturation, red=(sin*u+cos*v)*recipe.saturation;
        const shadow=recipe.cool*smoothstep(y,0,.08)*(1-smoothstep(y,.07,.52));
        const highlight=recipe.warm*smoothstep(y,.4,1);
        color[0]=y+red-shadow*.46+highlight;
        color[1]=y-(red*luma[0]+blue*luma[2])/luma[1]+shadow*.08+highlight*.38;
        color[2]=y+blue+shadow-highlight*.48;
        for (const value of color) data[offset++]=THREE.DataUtils.toHalfFloat(clamp(value,0,1));
        data[offset++]=0x3c00;
      }
    }
  }
  const texture = new THREE.Data3DTexture(data,LUT_SIZE,LUT_SIZE,LUT_SIZE);
  texture.name = `city-lut-${name}`;
  texture.format=THREE.RGBAFormat;
  texture.type=THREE.HalfFloatType;
  texture.minFilter=texture.magFilter=THREE.LinearFilter;
  texture.needsUpdate=true;
  return texture;
}

export function gradingBlend({pmrem, hour, time='day', weather}={}) {
  const from = pmrem?.a ?? time, to = pmrem?.b ?? from;
  // PMREM aliases morning to day because both share the same environment map.
  const a = from === 'day' && hour >= 8.5 && hour < 12 ? 'morning' : from;
  const b = to === 'day' && hour >= 5.5 && hour < 8.5 ? 'morning' : to;
  const weight=clamp(pmrem?.weight ?? 0,0,1);
  const night=lerp(Number(a==='night'),Number(b==='night'),weight);
  return {a,b,weight,rainWeight:weather==='rain' ? night : 0};
}

const gradeGLSL = /* glsl */`
uniform highp sampler3D cityLutA, cityLutB, cityLutRain;
uniform float cityLutBlend, cityLutRainBlend;
uniform int cityToneCurve;
uniform bool cityLutEnabled;
// Display-linear adaptation of the AgX Punchy look. The power keeps black
// anchored and darkens raised shadows, and luma-based saturation restores chroma.
vec3 cityAgXPunchy(vec3 color) {
  vec3 curve = pow(AgXToneMapping(color), vec3(1.35));
  curve += 0.40 * curve * (1.0 - curve) * smoothstep(0.025, 0.20, curve);
  float luma = dot(curve, vec3(0.2126, 0.7152, 0.0722));
  return clamp(mix(vec3(luma), curve, 1.4), 0.0, 1.0);
}
vec3 CustomToneMapping(vec3 color) {
  vec3 mapped;
  if (cityToneCurve == 1) mapped = ACESFilmicToneMapping(color);
  else if (cityToneCurve == 2) mapped = NeutralToneMapping(color);
  else mapped = cityAgXPunchy(color);
  if (!cityLutEnabled) return mapped;
  vec3 uvw = (clamp(mapped,0.0,1.0)*31.0+0.5)/32.0;
  if (cityLutRainBlend >= 1.0) return texture(cityLutRain,uvw).rgb;
  vec3 graded = texture(cityLutA,uvw).rgb;
  if (cityLutBlend > 0.0)
    graded = mix(graded,texture(cityLutB,uvw).rgb,cityLutBlend);
  if (cityLutRainBlend > 0.0)
    graded = mix(graded,texture(cityLutRain,uvw).rgb,cityLutRainBlend);
  return graded;
}`;

const rendererGrades = new WeakMap();
const boundMaterials = new WeakMap();
const wrappedMaterials = new WeakSet();
let installed = false;

export function createColorGrading(renderer) {
  if (!installed) {
    const chunk = THREE.ShaderChunk.tonemapping_pars_fragment;
    const identity = 'vec3 CustomToneMapping( vec3 color ) { return color; }';
    if (!chunk.includes(identity)) throw new Error('Three.js custom tone mapping shader changed');
    THREE.ShaderChunk.tonemapping_pars_fragment = chunk.replace(identity,gradeGLSL);
    installed=true;
  }
  const uniforms = {
    cityLutA:{value:null},cityLutB:{value:null},cityLutRain:{value:null},
    cityLutBlend:{value:0},cityLutRainBlend:{value:0},cityToneCurve:{value:0},cityLutEnabled:{value:false},
  };
  rendererGrades.set(renderer,uniforms);
  let bound=boundMaterials.get(renderer);
  if (!bound) boundMaterials.set(renderer,bound=new WeakSet());
  let textures;
  let activeProfileKey = 'legacy-gen1';
  let blend;

  function resolveLutRecipes(artProfileConfig) {
    if (!artProfileConfig || (artProfileConfig.profileId !== 'route-b-2024' && artProfileConfig.profileId !== 'next-gen4-preview')) {
      return presets;
    }
    const dayLut = artProfileConfig.daylight?.lut ?? presets.day;
    const rainNightLut = artProfileConfig.rainNight?.lut ?? presets['rain-night'];
    return {
      morning: { ...dayLut, saturation: Math.min(dayLut.saturation ?? 0.84, 0.88), warm: Math.max(dayLut.warm ?? 0.008, 0.012) },
      day: dayLut,
      sunset: { ...presets.sunset, saturation: Math.min(presets.sunset.saturation, 0.94), lift: dayLut.lift ?? presets.sunset.lift },
      night: {
        lift: [
          (rainNightLut.lift?.[0] ?? 0.012) * 0.78,
          (rainNightLut.lift?.[1] ?? 0.015) * 0.78,
          (rainNightLut.lift?.[2] ?? 0.024) * 0.82,
        ],
        gamma: Math.max(1.02, (rainNightLut.gamma ?? 1.04) - 0.01),
        gain: rainNightLut.gain ?? presets.night.gain,
        saturation: rainNightLut.saturation ?? 0.96,
        hue: rainNightLut.hue ?? -2,
        cool: rainNightLut.cool ?? 0.024,
        warm: rainNightLut.warm ?? 0.012,
      },
      'rain-night': rainNightLut,
    };
  }

  function bind(material) {
    if (!material?.toneMapped || bound.has(material)) return;
    bound.add(material);
    if (wrappedMaterials.has(material)) return;
    // Preserve the material's existing shader hooks and program cache identity.
    const descriptor=Object.getOwnPropertyDescriptor(material,'onBeforeCompile');
    let compile=material.onBeforeCompile;
    const cacheKey=material.customProgramCacheKey;
    const withGrade=function(shader,activeRenderer) {
      (descriptor?.get?.call(this) ?? compile).call(this,shader,activeRenderer);
      if (boundMaterials.get(activeRenderer)?.has(this)) {
        Object.assign(shader.uniforms,rendererGrades.get(activeRenderer));
      }
    };
    Object.defineProperty(material,'onBeforeCompile',{
      configurable:true,get:()=>withGrade,
      set(next) {
        if (descriptor?.set) descriptor.set.call(this,next);
        else compile=next;
      },
    });
    if (cacheKey === THREE.Material.prototype.customProgramCacheKey) {
      material.customProgramCacheKey=()=>compile.toString();
    }
    wrappedMaterials.add(material);
  }

  return {
    uniforms,
    sync({toneMapping='aces',lutEnabled=false,sample,artProfileConfig=null}) {
      uniforms.cityToneCurve.value=toneMapping==='aces' ? 1 : toneMapping==='neutral' ? 2 : 0;
      uniforms.cityLutEnabled.value=lutEnabled;
      blend=undefined;
      if (!lutEnabled) return;
      const nextProfileKey = (artProfileConfig?.profileId === 'route-b-2024' || artProfileConfig?.profileId === 'next-gen4-preview')
        ? artProfileConfig.profileId
        : 'legacy-gen1';
      if (textures && nextProfileKey !== activeProfileKey) {
        Object.values(textures).forEach(texture=>texture.dispose());
        textures = undefined;
      }
      if (!textures) {
        activeProfileKey = nextProfileKey;
        const activeRecipes = resolveLutRecipes(artProfileConfig);
        textures=Object.fromEntries(Object.keys(presets).map(name=>[name,makeColorLut(name, activeRecipes[name])]));
        // Allocate the whole resident set once, so time transitions require no
        // uploads and the byte count includes every resident cube.
        for (const texture of Object.values(textures)) renderer.initTexture?.(texture);
      }
      blend=gradingBlend(sample);
      uniforms.cityLutA.value=textures[blend.a] ?? textures.day;
      uniforms.cityLutB.value=textures[blend.b] ?? textures.day;
      uniforms.cityLutRain.value=textures['rain-night'];
      uniforms.cityLutBlend.value=blend.a===blend.b ? 0 : blend.weight;
      uniforms.cityLutRainBlend.value=blend.rainWeight;
    },
    bindScene(scene) {
      scene.traverseVisible(({material})=>{
        if (Array.isArray(material)) material.forEach(bind);
        else bind(material);
      });
      bind(scene.overrideMaterial);
    },
    evidence:()=>blend ? {enabled:true,size:LUT_SIZE,...blend} : {enabled:false},
    get bytes() {
      return textures ? Object.values(textures).reduce((sum,texture)=>sum+texture.image.data.byteLength,0) : 0;
    },
    release() {
      if (textures) Object.values(textures).forEach(texture=>texture.dispose());
      textures=blend=undefined;
      uniforms.cityLutEnabled.value=false;
      uniforms.cityLutA.value=uniforms.cityLutB.value=uniforms.cityLutRain.value=null;
    },
  };
}
