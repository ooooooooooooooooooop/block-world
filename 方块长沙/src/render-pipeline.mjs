import * as THREE from 'three';
import {createColorGrading,TONE_MAPPINGS} from './color-grading.mjs';
import {isPassAllowedForTier,isSunOnlyPassAtNight} from './quality-governor.mjs';

export const BLOOM_MIPS = 6;
export const BLOOM_MIPS_MEDIUM = 4;
export const BLOOM_THRESHOLD = 1;
export const BLOOM_KNEE = .5;
const BLOOM_STRENGTH = 1.25;
const BLOOM_STRENGTH_EPS = 1e-3;
const PASS_INTENSITY_EPS = 1e-3;
// The incoming tent supplies the broad shoulder. Each finer mip keeps its
// own contribution, including the two levels that resolve small emitters.
const BLOOM_COARSE_WEIGHTS = [.72,.64,.50,.36,.24];
const stages = ['afterScene','beforeBloom','afterBloom','beforeComposite'];

export function hdrSamples({quality,mobile,weak}) {
  if (mobile || weak) return 0;
  return quality==='high' || quality==='ultra' ? 4 : quality==='medium' ? 2 : 0;
}

export function resolveBloomStrength(options={}) {
  const {glow,bloomStrength,artProfileConfig}=options;
  if (Number.isFinite(glow) && glow<=BLOOM_STRENGTH_EPS) return 0;
  if (Number.isFinite(bloomStrength)) return Math.max(0,bloomStrength);
  const profileStrength=artProfileConfig?.bloom?.strength;
  if (Number.isFinite(profileStrength)) return Math.max(0,profileStrength);
  return BLOOM_STRENGTH;
}

export function resolveBloomMipCount(options={}) {
  const {quality,mobile,bloomMips,artProfileConfig}=options;
  if (Number.isFinite(bloomMips)) return Math.max(2,Math.min(BLOOM_MIPS,Math.round(bloomMips)));
  const tierCap=(mobile || quality==='medium') ? BLOOM_MIPS_MEDIUM : BLOOM_MIPS;
  const profileMips=artProfileConfig?.bloom?.mips;
  if (Number.isFinite(profileMips)) return Math.max(2,Math.min(tierCap,Math.round(profileMips)));
  return tierCap;
}

function useBloom(options={}) {
  const {quality,enabled=true,weak,interior,hour,sample}=options;
  if (!enabled || weak || interior || quality==='low') return false;
  const effectiveHour=Number.isFinite(hour) ? hour : (Number.isFinite(sample?.hour) ? sample.hour : NaN);
  const lightStripsActive=!Number.isFinite(effectiveHour) || effectiveHour>=17.5 || effectiveHour<5.5;
  if (!lightStripsActive) return false;
  return resolveBloomStrength(options)>BLOOM_STRENGTH_EPS;
}

function isPassActive(pass,name,options={}) {
  if (typeof pass!=='function') return false;
  if (pass.enabled===false) return false;
  if (!options?.allowOverBudgetPasses && !isPassAllowedForTier(options?.quality,name)) return false;
  if (!options?.forceSunPassesAtNight && isSunOnlyPassAtNight(name,options)) return false;
  if (typeof pass.isEnabled==='function' && !pass.isEnabled(options)) return false;
  if (typeof pass.isActive==='function' && !pass.isActive(options)) return false;
  if (Number.isFinite(pass.intensity) && pass.intensity<=PASS_INTENSITY_EPS) return false;
  if (Number.isFinite(pass.strength) && pass.strength<=PASS_INTENSITY_EPS) return false;
  if (typeof pass.getIntensity==='function') {
    const value=pass.getIntensity(options);
    if (Number.isFinite(value) && value<=PASS_INTENSITY_EPS) return false;
  }
  const disabled=options?.disabledPasses;
  if (disabled && (typeof disabled.has==='function' ? disabled.has(name) : Array.isArray(disabled) && disabled.includes(name))) {
    return false;
  }
  const intensities=options?.passIntensities;
  if (intensities && Object.hasOwn(intensities,name)) {
    const value=intensities[name];
    if (Number.isFinite(value) && value<=PASS_INTENSITY_EPS) return false;
  }
  return true;
}

const vertex = /* glsl */`
varying vec2 screenUv;
void main() {
  screenUv=uv;
  gl_Position=vec4(position.xy,0.0,1.0);
}`;

const sanitizeGlsl = /* glsl */`
vec3 sanitizeRgb(vec3 c, float hi) {
  return vec3(
    (c.r >= 0.0 && c.r <= hi) ? c.r : 0.0,
    (c.g >= 0.0 && c.g <= hi) ? c.g : 0.0,
    (c.b >= 0.0 && c.b <= hi) ? c.b : 0.0
  );
}`;

const extraction = /* glsl */`
uniform float bloomThreshold, bloomKnee, exposure;
vec3 extractBloom(vec3 color) {
  float peak=max(max(color.r,color.g),color.b)*exposure;
  float soft=clamp(peak-bloomThreshold+bloomKnee,0.0,2.0*bloomKnee);
  soft=soft*soft/(4.0*bloomKnee);
  return color*(max(soft,peak-bloomThreshold)/max(peak,0.0001));
}`;

const downsample = /* glsl */`
varying vec2 screenUv;
uniform sampler2D source;
uniform vec2 texel;
uniform bool extract;
`+sanitizeGlsl+extraction+/* glsl */`
vec3 tap(vec2 offset) {
  vec3 rgb=sanitizeRgb(texture2D(source,screenUv+offset*texel).rgb, 64.0);
  return extract ? sanitizeRgb(extractBloom(rgb), 64.0) : rgb;
}
void karis(vec3 group,float weight,inout vec3 rgb,inout float total) {
  // Weight groups to keep subpixel lights from flickering during camera motion.
  if (extract) weight /= 1.0+dot(group,vec3(.2126,.7152,.0722))*exposure;
  rgb+=group*weight;
  total+=weight;
}
void main() {
  vec3 a=tap(vec2(-2, 2)), b=tap(vec2(0, 2)), c=tap(vec2(2, 2));
  vec3 d=tap(vec2(-2, 0)), e=tap(vec2(0, 0)), f=tap(vec2(2, 0));
  vec3 g=tap(vec2(-2,-2)), h=tap(vec2(0,-2)), i=tap(vec2(2,-2));
  vec3 j=tap(vec2(-1, 1)), k=tap(vec2(1, 1));
  vec3 l=tap(vec2(-1,-1)), m=tap(vec2(1,-1));
  vec3 rgb=vec3(0.0);
  float total=0.0;
  karis((a+b+d+e)*.25,.125,rgb,total);
  karis((b+c+e+f)*.25,.125,rgb,total);
  karis((d+e+g+h)*.25,.125,rgb,total);
  karis((e+f+h+i)*.25,.125,rgb,total);
  karis((j+k+l+m)*.25,.5,rgb,total);
  gl_FragColor=vec4(sanitizeRgb(rgb/max(total,1e-5), 64.0),1.0);
}`;

const upsample = /* glsl */`
varying vec2 screenUv;
uniform sampler2D source;
uniform vec2 texel;
uniform float coarseWeight;
`+sanitizeGlsl+/* glsl */`
vec3 tap(vec2 offset) {return sanitizeRgb(texture2D(source,screenUv+offset*texel*1.35).rgb, 64.0);}
void main() {
  vec3 rgb=4.0*tap(vec2(0));
  rgb+=2.0*(tap(vec2(-1,0))+tap(vec2(1,0))+tap(vec2(0,-1))+tap(vec2(0,1)));
  rgb+=tap(vec2(-1,-1))+tap(vec2(-1,1))+tap(vec2(1,-1))+tap(vec2(1,1));
  // Fixed-function blending mixes the tent with the existing finer mip.
  gl_FragColor=vec4(sanitizeRgb(rgb/16.0, 64.0),coarseWeight);
}`;

const composite = /* glsl */`
varying vec2 screenUv;
uniform sampler2D source, bloom;
uniform vec2 texel;
uniform float strength;
uniform bool fxaa;
`+sanitizeGlsl+/* glsl */`
vec3 sceneColor(vec2 uv) {return sanitizeRgb(texture2D(source,uv).rgb, 64.0);}
float luma(vec3 rgb) {return dot(sqrt(max(rgb,vec3(0.0))),vec3(.299,.587,.114));}
vec3 antialias(vec3 rgb) {
  float nw=luma(sceneColor(screenUv+texel*vec2(-1,-1)));
  float ne=luma(sceneColor(screenUv+texel*vec2( 1,-1)));
  float sw=luma(sceneColor(screenUv+texel*vec2(-1, 1)));
  float se=luma(sceneColor(screenUv+texel*vec2( 1, 1)));
  float mid=luma(rgb), lo=min(mid,min(min(nw,ne),min(sw,se))), hi=max(mid,max(max(nw,ne),max(sw,se)));
  if (hi-lo < max(.0312,hi*.125)) return rgb;
  vec2 dir=vec2((sw+se)-(nw+ne),(nw+sw)-(ne+se));
  float reduce=max((nw+ne+sw+se)*.03125,.0078125);
  dir=clamp(dir/(min(abs(dir.x),abs(dir.y))+reduce),-8.0,8.0)*texel;
  vec3 a=.5*(sceneColor(screenUv-dir/6.0)+sceneColor(screenUv+dir/6.0));
  vec3 b=.5*a+.25*(sceneColor(screenUv-.5*dir)+sceneColor(screenUv+.5*dir));
  float value=luma(b);
  return value < lo || value > hi ? a : b;
}
void main() {
  vec3 rgb=sceneColor(screenUv);
  if (fxaa) rgb=antialias(rgb);
  if (strength > 0.0)
    rgb+=strength*sanitizeRgb(texture2D(bloom,screenUv).rgb, 64.0);
  gl_FragColor=vec4(sanitizeRgb(rgb, 64.0),1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

function target(width,height,samples,depth) {
  return new THREE.WebGLRenderTarget(width,height,{
    type:THREE.HalfFloatType,colorSpace:THREE.LinearSRGBColorSpace,samples,depthBuffer:depth,
    depthTexture:depth ? new THREE.DepthTexture(width,height,THREE.UnsignedIntType) : null,
  });
}

function screenPasses(grading) {
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,2,0,0,2],2));
  const source={value:null}, texel={value:new THREE.Vector2()};
  const extractionUniforms={
    bloomThreshold:{value:BLOOM_THRESHOLD}, bloomKnee:{value:BLOOM_KNEE}, exposure:{value:1},
  };
  const shader=(fragmentShader,uniforms,settings={})=>new THREE.ShaderMaterial({
    vertexShader:vertex,fragmentShader,uniforms:{source,texel,...uniforms},toneMapped:false,
    depthTest:false,depthWrite:false,...settings,
  });
  const down=shader(downsample,{...extractionUniforms,extract:{value:false}});
  const up=shader(upsample,{coarseWeight:{value:0}},{
    blending:THREE.CustomBlending,blendSrc:THREE.SrcAlphaFactor,blendDst:THREE.OneMinusSrcAlphaFactor,
  });
  const output=shader(composite,{
    ...grading.uniforms,bloom:{value:null},strength:{value:0},fxaa:{value:false},
  },{toneMapped:true});
  const scene=new THREE.Scene(), mesh=new THREE.Mesh(geometry,output), camera=new THREE.Camera();
  mesh.frustumCulled=false;
  scene.add(mesh);
  return {
    scene,mesh,camera,geometry,down,up,output,source,texel,
    exposure:extractionUniforms.exposure,
    bloomThreshold:extractionUniforms.bloomThreshold,
    bloomKnee:extractionUniforms.bloomKnee,
  };
}

function gpuTimers() {
  let gl, ext, frameId=0, frame, latest=null, pending=[], queryCount=0;
  function discardPending(lost=false) {
    if (!lost) for (const {queries} of pending) {
      for (const {query} of queries) gl.deleteQuery(query);
    }
    pending=[];
    queryCount=0;
  }
  return {
    beginFrame(context) {
      if (context!==gl) {
        this.release(gl?.isContextLost?.());
        gl=context;
        ext=gl?.getExtension?.('EXT_disjoint_timer_query_webgl2');
      }
      frame={frameId:++frameId,queries:[],gpuMs:{}};
      if (!ext) return;
      // An outer elapsed query owns the disjoint flag for its measurement.
      // Discard overlapping pass queries before handing off that flag.
      frame.external=Boolean(gl.getQuery(ext.TIME_ELAPSED_EXT,gl.CURRENT_QUERY));
      if (frame.external || gl.getParameter(ext.GPU_DISJOINT_EXT)) {
        discardPending();
        latest=null;
        return;
      }
      pending=pending.filter(sample=>{
        if (!sample.queries.every(({query})=>gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE))) return true;
        for (const {passName,query} of sample.queries) {
          sample.gpuMs[passName]=gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6;
          gl.deleteQuery(query);
          queryCount--;
        }
        if (!sample.failed && (!latest || sample.frameId>latest.frameId)) {
          latest={frameId:sample.frameId,gpuMs:sample.gpuMs};
        }
        return false;
      });
    },
    measure(passName,draw) {
      if (!ext || frame.external) return draw();
      frame.gpuMs[passName]=null;
      if (queryCount>=64) return draw();
      const query=gl.createQuery();
      if (!query) return draw();
      gl.beginQuery(ext.TIME_ELAPSED_EXT,query);
      try {return draw();}
      catch (error) {frame.failed=true;throw error;}
      finally {
        gl.endQuery(ext.TIME_ELAPSED_EXT);
        if (!frame.queries.length) pending.push(frame);
        frame.queries.push({passName,query});
        queryCount++;
      }
    },
    timing() {
      return latest && {frameId:latest.frameId,gpuMs:{...latest.gpuMs}};
    },
    evidence(names) {
      if (!latest || !names.some(name=>latest.gpuMs[name]!=null)) return null;
      return Object.fromEntries(names.map(name=>[name,latest.gpuMs[name]??null]));
    },
    release(lost) {
      discardPending(lost);
      gl=ext=undefined; frame=undefined; latest=null;
    },
  };
}

const emptyStats = reason=>({reason,extraDrawCalls:0,redrawTriangles:0,batches:0});

export function createRenderPipeline(renderer) {
  const size=new THREE.Vector2(), passResolution=new THREE.Vector2(), grading=createColorGrading(renderer), timers=gpuTimers();
  const passes=new Map(stages.map(stage=>[stage,new Map()]));
  const nextPassId=new Map(stages.map(stage=>[stage,0]));
  const viewProjection=new THREE.Matrix4(), prevViewProjection=new THREE.Matrix4();
  let main, mips=[], screen, lost=false, disposed=false, unavailable=false, msaaFailed=false;
  let stats=emptyStats('idle'), names=[], skippedNames=[], toneMapping='aces';
  let externalTaaActive=false, lastTaaActive=false, hasPrevViewProjection=false, lastJitter=null;
  let g4MemoryProviders={}, lastG4AllocatedSnapshot=null;
  let rtAllocations=0;

  const G4_MEMORY_KEYS=['gi','volumetric','taa','cloudShadows','contactShadows','waterMicro','cityLife'];

  function normalizeNonNegativeInt(value) {
    return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
  }

  function readProviderBytes(provider, fallback) {
    if (disposed) return 0;
    let raw;
    if (typeof provider==='function') {
      const result=provider();
      raw=typeof result==='number' ? result : (result?.allocatedBytes ?? result?.bytes);
    } else if (provider && typeof provider==='object') {
      const ev=typeof provider.evidence==='function' ? provider.evidence() : provider;
      raw=ev?.allocatedBytes ?? ev?.bytes;
    } else if (fallback!==undefined) {
      raw=typeof fallback==='number' ? fallback : (fallback?.allocatedBytes ?? fallback?.bytes);
    }
    return normalizeNonNegativeInt(raw);
  }

  function computeG4AllocatedBytes() {
    const breakdown={};
    let total=0;
    for (const key of G4_MEMORY_KEYS) {
      const bytes=readProviderBytes(g4MemoryProviders[key],lastG4AllocatedSnapshot?.[key]);
      breakdown[key]=bytes;
      total+=bytes;
    }
    return {...breakdown,total};
  }

  function hasActivePass(options) {
    for (const stagePasses of passes.values()) {
      for (const [pass,name] of stagePasses) {
        if (isPassActive(pass,name,options)) return true;
      }
    }
    return false;
  }

  function resolveTaaActive(options) {
    if (typeof options?.taaActive==='boolean') return options.taaActive;
    if (externalTaaActive) return true;
    for (const stagePasses of passes.values()) {
      for (const [pass,name] of stagePasses) {
        if (!isPassActive(pass,name,options)) continue;
        if (typeof pass?.wantsMsaaDisabled==='function' && pass.wantsMsaaDisabled()) return true;
      }
    }
    return false;
  }

  function outputCurve(lutEnabled,curveName=toneMapping) {
    return lutEnabled || curveName==='agx' ? THREE.CustomToneMapping : TONE_MAPPINGS[curveName];
  }

  function releaseBloomTargets() {
    mips.forEach(mip=>mip.dispose());
    mips=[];
    if (screen) screen.output.uniforms.bloom.value=null;
  }

  function releaseTargets() {
    main?.dispose();
    main=undefined;
    releaseBloomTargets();
    if (screen) screen.source.value=null;
  }

  function release() {
    releaseTargets();
    timers.release(lost);
    grading.release();
    stats=emptyStats('idle');
    names=[];
    skippedNames=[];
    lastTaaActive=false;
    hasPrevViewProjection=false;
    lastJitter=null;
  }

  function releaseScreen() {
    if (!screen) return;
    for (const resource of [screen.geometry,screen.down,screen.up,screen.output]) resource.dispose();
    screen=undefined;
  }

  function ensureTargets(samples,bloomMipCount,gl) {
    renderer.getDrawingBufferSize(size);
    const width=Math.max(1,size.x), height=Math.max(1,size.y);
    if (main && (main.width!==width || main.height!==height)) releaseTargets();
    else if (main && main.samples!==samples) {
      main.dispose();
      main=undefined;
      if (screen) screen.source.value=null;
    }
    const check=rt=>{
      renderer.setRenderTarget(rt);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) {
        throw new Error('Incomplete HDR framebuffer');
      }
    };
    if (!main) {
      main=target(width,height,samples,true);
      rtAllocations++;
      check(main);
    }
    if (bloomMipCount<=0) {
      if (mips.length) releaseBloomTargets();
    } else if (mips.length!==bloomMipCount) {
      // Reuse existing prefix mips whose dimensions already match this drawing buffer.
      let w=width, h=height;
      let reusable=0;
      for (let level=0;level<Math.min(mips.length,bloomMipCount);level++) {
        w=Math.max(1,Math.ceil(w/2)); h=Math.max(1,Math.ceil(h/2));
        if (mips[level].width===w && mips[level].height===h) reusable=level+1;
        else break;
      }
      if (reusable<mips.length) {
        for (let level=reusable;level<mips.length;level++) mips[level].dispose();
        mips.length=reusable;
        if (reusable===0 && screen) screen.output.uniforms.bloom.value=null;
      }
      w=reusable>0 ? mips[reusable-1].width : width;
      h=reusable>0 ? mips[reusable-1].height : height;
      for (let level=reusable;level<bloomMipCount;level++) {
        w=Math.max(1,Math.ceil(w/2)); h=Math.max(1,Math.ceil(h/2));
        const mip=target(w,h,0,false);
        rtAllocations++;
        mips.push(mip);
        check(mip);
      }
    }
  }

  function draw(material,source,output) {
    screen.mesh.material=material;
    screen.source.value=source.texture;
    screen.texel.value.set(1/source.width,1/source.height);
    if (output) renderer.setRenderTarget(output);
    renderer.render(screen.scene,screen.camera);
  }

  function direct(scene,camera,setGeometryHalo,reason,lut,skipped=[],sceneRevision) {
    if (main) releaseTargets();
    stats=emptyStats(reason);
    names=['scene'];
    skippedNames=skipped;
    lastTaaActive=false;
    setGeometryHalo(false);
    const previous=renderer.toneMapping;
    const curve=outputCurve(lut);
    if (curve===THREE.CustomToneMapping) grading.bindScene(scene,sceneRevision);
    renderer.toneMapping=curve;
    try {timers.measure('scene',()=>renderer.render(scene,camera));}
    finally {renderer.toneMapping=previous;}
    return false;
  }

  function collectInactivePassNames(options) {
    const skipped=[];
    for (const [stage,stagePasses] of passes) {
      for (const [pass,name] of stagePasses) {
        if (!isPassActive(pass,name,options)) skipped.push(`${stage}:${name}`);
      }
    }
    return skipped;
  }

  function render(scene,camera,options={},setGeometryHalo=()=>{}) {
    if (disposed || lost) return false;
    if (options.g4AllocatedBytes && typeof options.g4AllocatedBytes==='object') {
      lastG4AllocatedSnapshot=options.g4AllocatedBytes;
    }
    toneMapping=Object.hasOwn(TONE_MAPPINGS,options.toneMapping) ? options.toneMapping : 'aces';
    const {lutEnabled=false,sample,artProfileConfig=null}=options;
    if (!lutEnabled && grading.bytes) grading.release();
    grading.sync({toneMapping,lutEnabled,sample,artProfileConfig});
    const gl=renderer.getContext?.();
    timers.beginFrame(gl);
    const previous=renderer.getRenderTarget?.() ?? null;
    const bloom=useBloom(options);
    const bloomStrength=bloom ? resolveBloomStrength(options) : 0;
    const bloomMipCount=bloom ? resolveBloomMipCount(options) : 0;
    const post=!options.interior && !options.weak && options.quality!=='low' &&
      (bloom || hasActivePass(options));
    if (!post || previous) {
      return direct(scene,camera,setGeometryHalo,'direct',lutEnabled && !previous,collectInactivePassNames(options),options.sceneRevision);
    }
    if (unavailable || !renderer.extensions?.has?.('EXT_color_buffer_float')) {
      return direct(scene,camera,setGeometryHalo,'unavailable',lutEnabled,[],options.sceneRevision);
    }
    const taaActive=resolveTaaActive(options);
    let samples=taaActive ? 0 : Math.min(hdrSamples(options),renderer.capabilities?.maxSamples??4);
    if (msaaFailed) samples=0;
    try {
      ensureTargets(samples,bloomMipCount,gl);
    } catch {
      releaseTargets();
      if (samples) {
        msaaFailed=true;
        samples=0;
        try {ensureTargets(samples,bloomMipCount,gl);}
        catch {unavailable=true;}
      } else unavailable=true;
      renderer.setRenderTarget(null);
      if (unavailable) return direct(scene,camera,setGeometryHalo,'unavailable',lutEnabled,[],options.sceneRevision);
    }

    screen ??= screenPasses(grading);
    const {info,autoClear}=renderer, autoReset=info.autoReset, previousTone=renderer.toneMapping;
    if (autoReset) info.reset();
    info.autoReset=false;
    names=[];
    skippedNames=[];
    const measure=(name,operation)=>{
      names.push(name);
      return timers.measure(name,operation);
    };
    try {
      setGeometryHalo(bloom);
      renderer.setRenderTarget(main);
      // RGBA16F contract: opaque alpha = 1 - reflectivity. Three's opaque
      // material output defaults to 1. Future reflectors can author it here.
      measure('scene',()=>renderer.render(scene,camera));
      const calls=info.render.calls;
      let source=main;
      lastJitter=options.jitter ?? options.cameraJitter ?? null;
      const hasMatrices=Boolean(camera?.projectionMatrix && camera?.matrixWorldInverse);
      if (hasMatrices) viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
      const context={
        renderer,scene,camera,mainColorTexture:main.texture,depthTexture:main.depthTexture,
        mainTarget:main,bloomTexture:null,taaActive,jitter:lastJitter,
        viewProjection:hasMatrices ? viewProjection : null,
        prevViewProjection:hasPrevViewProjection ? prevViewProjection : null,
        resolution:passResolution,
        colorTexture:source.texture,
        colorTarget:source,
      };
      const run=stage=>{
        const stagePasses=passes.get(stage);
        if (!stagePasses.size) return;
        for (const [pass,name] of [...stagePasses]) {
          if (!isPassActive(pass,name,options)) {
            skippedNames.push(`${stage}:${name}`);
            continue;
          }
          passResolution.copy(size);
          context.colorTexture=source.texture;
          context.colorTarget=source;
          const replacement=measure(`${stage}:${name}`,()=>pass(context));
          // Replacement targets remain owned by the pass, with dimensions and
          // linear HDR encoding supplied by that pass.
          if (replacement?.isWebGLRenderTarget) source=replacement;
        }
      };
      run('afterScene');
      run('beforeBloom');
      renderer.autoClear=false;
      screen.exposure.value=renderer.toneMappingExposure;
      if (bloom && mips.length) {
        const profileBloom=artProfileConfig?.bloom;
        screen.bloomThreshold.value=Number.isFinite(profileBloom?.threshold) ? profileBloom.threshold : BLOOM_THRESHOLD;
        screen.bloomKnee.value=Number.isFinite(profileBloom?.knee) ? profileBloom.knee : BLOOM_KNEE;
        const coarseWeights=Array.isArray(profileBloom?.coarseWeights) ? profileBloom.coarseWeights : BLOOM_COARSE_WEIGHTS;
        measure('bloomDown',()=>{
          for (let level=0;level<mips.length;level++) {
            screen.down.uniforms.extract.value=level===0;
            draw(screen.down,level===0 ? source : mips[level-1],mips[level]);
          }
        });
        measure('bloomUp',()=>{
          for (let level=mips.length-1;level>0;level--) {
            screen.up.uniforms.coarseWeight.value=coarseWeights[level-1] ?? BLOOM_COARSE_WEIGHTS[level-1];
            draw(screen.up,mips[level],mips[level-1]);
          }
        });
        context.bloomTexture=mips[0].texture;
      }
      run('afterBloom');
      run('beforeComposite');
      renderer.setRenderTarget(null);
      renderer.autoClear=autoClear;
      renderer.toneMapping=outputCurve(lutEnabled);
      screen.output.uniforms.bloom.value=context.bloomTexture;
      screen.output.uniforms.strength.value=bloom ? bloomStrength : 0;
      screen.output.uniforms.fxaa.value=samples===0 && !taaActive;
      measure('composite',()=>draw(screen.output,source,null));
      lastTaaActive=taaActive;
      if (hasMatrices) {
        prevViewProjection.copy(viewProjection);
        hasPrevViewProjection=true;
      }
      stats={...emptyStats('active'),extraDrawCalls:info.render.calls-calls};
      return true;
    } finally {
      renderer.setRenderTarget(null);
      renderer.autoClear=autoClear;
      renderer.toneMapping=previousTone;
      info.autoReset=autoReset;
    }
  }

  function addPass(stage,pass,name) {
    if (!passes.has(stage)) throw new RangeError(`Unknown HDR stage: ${stage}`);
    if (typeof pass!=='function') throw new TypeError('A pipeline pass must be a function');
    const registered=passes.get(stage);
    if (!registered.has(pass)) {
      const id=nextPassId.get(stage);
      const key=name ?? String(id);
      if (typeof key!=='string' || !key.trim()) throw new TypeError('A pipeline pass name must be a nonempty string');
      if ([...registered.values()].includes(key)) throw new RangeError(`Duplicate HDR pass name: ${stage}:${key}`);
      registered.set(pass,key);
      nextPassId.set(stage,id+1);
    }
    return ()=>removePass(stage,pass);
  }
  const removePass=(stage,pass)=>passes.get(stage)?.delete(pass) ?? false;

  function willUseHdrTarget(options={}) {
    if (lost || disposed || unavailable) return false;
    const previous=renderer.getRenderTarget?.() ?? null;
    if (previous) return false;
    const bloom=useBloom(options);
    const post=!options.interior && !options.weak && options.quality!=='low' &&
      (bloom || hasActivePass(options));
    if (!post) return false;
    return Boolean(renderer.extensions?.has?.('EXT_color_buffer_float'));
  }

  function withWarmupTarget(options={},fn) {
    if (typeof fn!=='function') return undefined;
    const opts=options && typeof options==='object' ? options : {};
    const previous=renderer.getRenderTarget?.() ?? null;
    const previousTone=renderer.toneMapping;
    const curveName=Object.hasOwn(TONE_MAPPINGS,opts.toneMapping) ? opts.toneMapping : toneMapping;
    const lut=Boolean(opts.lutEnabled);
    const runDirectWarmup=()=>{
      grading.sync({toneMapping:curveName,lutEnabled:lut,sample:opts.sample,artProfileConfig:opts.artProfileConfig ?? null});
      const curve=outputCurve(lut,curveName);
      if (curve===THREE.CustomToneMapping) {
        if (opts.material) {
          if (Array.isArray(opts.material)) opts.material.forEach(grading.bindMaterial);
          else grading.bindMaterial(opts.material);
        } else if (opts.scene) {
          grading.bindScene(opts.scene,opts.sceneRevision);
        }
      }
      renderer.toneMapping=curve;
      return fn(false);
    };
    try {
      if (!willUseHdrTarget(opts)) return runDirectWarmup();
      const gl=renderer.getContext?.();
      const bloom=useBloom(opts);
      const bloomMipCount=bloom ? resolveBloomMipCount(opts) : 0;
      const taaActive=resolveTaaActive(opts);
      let samples=taaActive ? 0 : Math.min(hdrSamples(opts),renderer.capabilities?.maxSamples??4);
      if (msaaFailed) samples=0;
      try {
        ensureTargets(samples,bloomMipCount,gl);
      } catch {
        releaseTargets();
        if (samples) {
          msaaFailed=true;
          samples=0;
          try {ensureTargets(samples,bloomMipCount,gl);}
          catch {unavailable=true;}
        } else unavailable=true;
        renderer.setRenderTarget?.(previous);
        if (unavailable) return runDirectWarmup();
      }
      renderer.setRenderTarget?.(main);
      renderer.toneMapping=THREE.NoToneMapping;
      return fn(true);
    } finally {
      renderer.setRenderTarget?.(previous);
      renderer.toneMapping=previousTone;
    }
  }

  let screenWarmupStarted=false;
  let warmedPostPasses=new WeakSet();
  let failedPostPasses=new WeakSet();

  function warmupPostPassesStep(scene,camera,options={},maxPasses=2) {
    if (disposed || lost || !willUseHdrTarget(options)) return true;
    const gl=renderer.getContext?.();
    const bloom=useBloom(options);
    const bloomMipCount=bloom ? resolveBloomMipCount(options) : 0;
    const taaActive=resolveTaaActive(options);
    let samples=taaActive ? 0 : Math.min(hdrSamples(options),renderer.capabilities?.maxSamples??4);
    if (msaaFailed) samples=0;
    const previous=renderer.getRenderTarget?.() ?? null;
    const previousTone=renderer.toneMapping;
    const autoClear=renderer.autoClear;
    try {
      ensureTargets(samples,bloomMipCount,gl);
    } catch {
      renderer.setRenderTarget?.(previous);
      return true;
    }
    const hasMatrices=Boolean(camera?.projectionMatrix && camera?.matrixWorldInverse);
    if (hasMatrices) viewProjection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    const context={
      renderer,scene,camera,mainColorTexture:main.texture,depthTexture:main.depthTexture,
      mainTarget:main,bloomTexture:mips[0]?.texture ?? null,taaActive,jitter:null,
      viewProjection:hasMatrices ? viewProjection : null,
      prevViewProjection:null,
      resolution:size.clone(),
      colorTexture:main.texture,
      colorTarget:main,
    };
    const skipPlanar=Boolean(options.skipPlanarReflection);
    let executed=0;
    let remaining=false;
    try {
      for (const stage of stages) {
        const stagePasses=passes.get(stage);
        if (!stagePasses?.size) continue;
        for (const [pass,name] of [...stagePasses]) {
          if (skipPlanar && name==='planarReflection') continue;
          if (warmedPostPasses.has(pass) || failedPostPasses.has(pass)) continue;
          if (!isPassActive(pass,name,options)) continue;
          if (executed>=maxPasses) {
            remaining=true;
            break;
          }
          try {
            pass(context);
            warmedPostPasses.add(pass);
          } catch {
            failedPostPasses.add(pass);
          }
          executed++;
        }
        if (remaining) break;
      }
    } finally {
      renderer.setRenderTarget?.(previous);
      renderer.autoClear=autoClear;
      renderer.toneMapping=previousTone;
    }
    return !remaining;
  }

  function warmupScreenPasses(options={}) {
    const opts=options && typeof options==='object' ? options : {};
    if (screenWarmupStarted || !willUseHdrTarget(opts)) return null;
    if (typeof renderer.compileAsync!=='function' || !renderer.extensions?.has?.('KHR_parallel_shader_compile')) return null;
    const previous=renderer.getRenderTarget?.() ?? null;
    const previousTone=renderer.toneMapping;
    const gl=renderer.getContext?.();
    const bloom=useBloom(opts);
    const bloomMipCount=bloom ? resolveBloomMipCount(opts) : 0;
    const taaActive=resolveTaaActive(opts);
    let samples=taaActive ? 0 : Math.min(hdrSamples(opts),renderer.capabilities?.maxSamples??4);
    if (msaaFailed) samples=0;
    try {
      ensureTargets(samples,bloomMipCount,gl);
    } catch {
      renderer.setRenderTarget?.(previous);
      return null;
    }
    screenWarmupStarted=true;
    screen ??= screenPasses(grading);
    const promises=[];
    const safeCompileAsync=()=>{
      try {
        return Promise.resolve(renderer.compileAsync(screen.scene,screen.camera)).catch(()=>{});
      } catch {
        return Promise.resolve();
      }
    };
    try {
      if (mips.length) {
        renderer.setRenderTarget?.(mips[0]);
        screen.mesh.material=screen.down;
        promises.push(safeCompileAsync());
        screen.mesh.material=screen.up;
        promises.push(safeCompileAsync());
      }
      const curveName=Object.hasOwn(TONE_MAPPINGS,opts.toneMapping) ? opts.toneMapping : toneMapping;
      const lut=Boolean(opts.lutEnabled);
      grading.sync({toneMapping:curveName,lutEnabled:lut,sample:opts.sample,artProfileConfig:opts.artProfileConfig ?? null});
      renderer.setRenderTarget?.(null);
      renderer.toneMapping=outputCurve(lut,curveName);
      screen.mesh.material=screen.output;
      promises.push(safeCompileAsync());
    } finally {
      renderer.setRenderTarget?.(previous);
      renderer.toneMapping=previousTone;
    }
    return promises.length ? Promise.all(promises) : null;
  }

  return {
    render,release,releaseTargets,addPass,removePass,willUseHdrTarget,withWarmupTarget,warmupScreenPasses,warmupPostPassesStep,
    setTaaActive(active) {externalTaaActive=Boolean(active);},
    setG4MemoryProviders(providers={}) {
      g4MemoryProviders=providers && typeof providers==='object' ? {...providers} : {};
    },
    resize() {
      if (!main) return;
      renderer.getDrawingBufferSize(size);
      if (size.x!==main.width || size.y!==main.height) releaseTargets();
    },
    contextLost() {lost=true;release();releaseScreen();},
    contextRestored() {release();lost=unavailable=msaaFailed=false;screenWarmupStarted=false;warmedPostPasses=new WeakSet();failedPostPasses=new WeakSet();},
    get bytes() {
      const mainBytes=main ? 12*main.width*main.height*(1+main.samples) : 0;
      return mainBytes+mips.reduce((sum,mip)=>sum+8*mip.width*mip.height,0)+grading.bytes;
    },
    evidence() {
      const g4AllocatedBytes=computeG4AllocatedBytes();
      return {...stats,targets:Number(Boolean(main))+mips.length,bytes:this.bytes,
        rtAllocations,
        g4AllocatedBytes,includesG4Bytes:false,
        passes:[...names],skippedPasses:[...skippedNames],msaa:main?.samples??0,msaaFallback:msaaFailed,
        fxaa:Boolean(main&&!main.samples&&!lastTaaActive),taa:Boolean(main&&lastTaaActive),
        jitter:lastJitter ? {...lastJitter} : null,
        bloomActive:mips.length>0,bloomMips:mips.length,lut:grading.evidence(),toneMapping,gpuMs:timers.evidence(names),gpuTiming:timers.timing()};
    },
    dispose() {
      if (disposed) return;
      disposed=true;
      externalTaaActive=false;
      lastTaaActive=false;
      g4MemoryProviders={};
      lastG4AllocatedSnapshot=null;
      screenWarmupStarted=false;
      warmedPostPasses=new WeakSet();
      failedPostPasses=new WeakSet();
      release();
      releaseScreen();
      for (const set of passes.values()) set.clear();
    },
  };
}
