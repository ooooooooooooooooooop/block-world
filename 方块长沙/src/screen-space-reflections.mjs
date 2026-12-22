import * as THREE from 'three';
import {reflectionTier} from './planar-reflection.mjs';

const vertexShader = /* glsl */`
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;
const shared = /* glsl */`
varying vec2 vUv;
uniform sampler2D uColor;
uniform sampler2D uDepth;
uniform mat4 uProjection;
uniform mat4 uInverseProjection;
uniform vec2 uSize;
vec3 sanitizeRgb(vec3 c, float hi) {
  return vec3(
    (c.r >= 0.0 && c.r <= hi) ? c.r : 0.0,
    (c.g >= 0.0 && c.g <= hi) ? c.g : 0.0,
    (c.b >= 0.0 && c.b <= hi) ? c.b : 0.0
  );
}
float reflectivity(vec2 p) {
  return clamp(1.0 - texture2D(uColor,p).a, 0.0, 1.0);
}
vec3 viewPoint(vec2 p, float depth) {
  vec4 position = uInverseProjection * vec4(p*2.0-1.0, depth*2.0-1.0, 1.0);
  float safeW = abs(position.w) > 1e-5 ? position.w : (position.w < 0.0 ? -1e-5 : 1e-5);
  return position.xyz / safeW;
}
float viewDepth(vec2 p) {
  return -viewPoint(p, texture2D(uDepth,p).r).z;
}
`;
export const ssrTraceShader = /* glsl */`
${shared}
uniform vec3 uViewUp;
uniform float uNear;

vec2 projectPoint(vec3 p) {
  vec4 clip = uProjection * vec4(p,1.0);
  float safeW = abs(clip.w) > 1e-5 ? clip.w : (clip.w < 0.0 ? -1e-5 : 1e-5);
  return clip.xy/safeW*0.5+0.5;
}
float edgeDistance(vec2 p) {
  vec2 edge = min(p,1.0-p);
  return min(edge.x,edge.y);
}
float separation(vec2 uv, float inverseDepth) {
  float safeInv = abs(inverseDepth) > 1e-4 ? inverseDepth : (inverseDepth < 0.0 ? -1e-4 : 1e-4);
  return 1.0/safeInv-viewDepth(uv);
}
void main() {
  gl_FragColor = vec4(0.0);
  float strength = reflectivity(vUv);
  float depth = texture2D(uDepth,vUv).r;
  if (strength < 0.045 || depth >= 0.999999) return;
  vec3 point = viewPoint(vUv,depth);
  if (-point.z > 750.0) return;
  vec3 right = viewPoint(vUv+vec2(1.0/uSize.x,0.0),texture2D(uDepth,vUv+vec2(1.0/uSize.x,0.0)).r);
  vec3 above = viewPoint(vUv+vec2(0.0,1.0/uSize.y),texture2D(uDepth,vUv+vec2(0.0,1.0/uSize.y)).r);
  vec3 dx = right-point, dy = above-point;
  vec3 normal = cross(dx,dy);
  float flatness = abs(dot(normal,uViewUp))/max(length(normal),1e-8);
  // Reject mixed-depth silhouettes and alpha left on upright transparent objects.
  if (flatness < 0.79 || max(length(dx),length(dy)) > max(2.0,-point.z*0.18)) return;
  vec3 ray = reflect(normalize(point),uViewUp);
  if (dot(ray,uViewUp) < 0.003) return;
  vec3 start = point + uViewUp*0.07 + ray*0.22;
  float reach = ray.z > 0.0 ? min(210.0,(-uNear*1.04-start.z)/ray.z) : 210.0;
  if (reach <= 0.3 || start.z >= -uNear) return;
  vec3 end = start + ray*reach;
  vec2 a = projectPoint(start), b = projectPoint(end);
  // Perspective-correct depth across a projected line. On a level camera
  // the ray runs up the screen columns, including lateral perspective drift.
  vec2 delta = b-a;
  vec2 edgeT = (step(vec2(0.0),delta)-a) / (delta+sign(delta+vec2(1e-8))*1e-8);
  float limit = min(1.0,min(abs(delta.x)<1e-6 ? 1.0 : edgeT.x,abs(delta.y)<1e-6 ? 1.0 : edgeT.y));
  if (limit <= 0.0 || edgeDistance(a) <= 0.0 || length(delta*limit*uSize) < 2.0) return;
  float za = -1.0/start.z, zb = -1.0/end.z;
  float previous = separation(a,za);
  for (int i=1; i<=24; i++) {
    float t = limit*float(i)/24.0;
    vec2 p = mix(a,b,t);
    float gap = separation(p,mix(za,zb,t));
    if (gap >= 0.0 && previous < 0.0) {
      float lo = t-limit/24.0, hi = t;
      for (int j=0; j<4; j++) {
        float mid = (lo+hi)*0.5;
        if (separation(mix(a,b,mid),mix(za,zb,mid)) < 0.0) lo=mid;
        else hi=mid;
      }
      vec2 hit = mix(a,b,hi);
      float hitInv = mix(za,zb,hi);
      float safeHitInv = abs(hitInv) > 1e-4 ? hitInv : (hitInv < 0.0 ? -1e-4 : 1e-4);
      float hitDepth = 1.0/safeHitInv;
      float error = hitDepth-viewDepth(hit);
      float thickness = clamp(0.055+hitDepth*0.008,0.12,2.4);
      if (error <= thickness && length(hit-vUv) > 2.0/uSize.y && reflectivity(hit) < 0.045) {
        float fade = smoothstep(0.0,0.075,edgeDistance(hit))
                   * smoothstep(0.0,0.035,edgeDistance(vUv))
                   * (1.0-smoothstep(thickness*0.55,thickness,error));
        gl_FragColor = vec4(hit,0.0,fade);
        return;
      }
    }
    previous=gap;
  }
}
`;
const compositeShader = /* glsl */`
${shared}
uniform sampler2D uTrace;
uniform sampler2D uBloom;
uniform float uBloomAvailable;
uniform vec2 uTraceSize;
void main() {
  vec4 base = texture2D(uColor,vUv);
  base.rgb = sanitizeRgb(base.rgb, 64.0);
  gl_FragColor = base;
  float strength = clamp(1.0-base.a,0.0,0.80);
  if (strength < 0.045 || texture2D(uDepth,vUv).r >= 0.999999) return;
  vec2 sampleUv = (floor(vUv*uTraceSize)+0.5)/uTraceSize;
  vec4 hit = texture2D(uTrace,sampleUv);
  if (hit.a <= 0.0 || abs(reflectivity(sampleUv)-strength)>0.20) return;
  float depth = viewDepth(vUv);
  if (abs(viewDepth(sampleUv)-depth)>max(0.22,depth*0.03)) return;
  // beforeBloom records the hits. By composition the first bloom level
  // contains the upsampled pyramid, available without a separate blur pass.
  float roughness = 1.0-smoothstep(0.05,0.62,strength);
  vec2 blur = vec2(mix(0.55,2.4,roughness),0.0)/uSize;
  vec3 reflected = sanitizeRgb(texture2D(uColor,hit.xy).rgb, 64.0)*0.60
                 + 0.20*(sanitizeRgb(texture2D(uColor,hit.xy-blur).rgb, 64.0)+sanitizeRgb(texture2D(uColor,hit.xy+blur).rgb, 64.0));
  if (uBloomAvailable > 0.0) {
    reflected += sanitizeRgb(texture2D(uBloom,hit.xy).rgb, 64.0) * mix(0.11,0.30,roughness);
  }
  reflected = sanitizeRgb(reflected, 64.0);
  // The main material already supplies the sky/planar fallback.
  gl_FragColor.rgb = sanitizeRgb(mix(base.rgb,reflected,strength*hit.a), 64.0);
}
`;

export function createScreenSpaceReflections() {
  const uniforms = {
    uColor:{value:null}, uDepth:{value:null}, uTrace:{value:null}, uBloom:{value:null}, uBloomAvailable:{value:0},
    uProjection:{value:new THREE.Matrix4()}, uInverseProjection:{value:new THREE.Matrix4()},
    uSize:{value:new THREE.Vector2()}, uTraceSize:{value:new THREE.Vector2()},
    uViewUp:{value:new THREE.Vector3()}, uNear:{value:0.1},
  };
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));
  const makeMaterial = fragmentShader => new THREE.ShaderMaterial({
    vertexShader,fragmentShader,uniforms,toneMapped:false,depthTest:false,depthWrite:false,
    blending:THREE.NoBlending,
  });
  const trace = makeMaterial(ssrTraceShader), composite = makeMaterial(compositeShader);
  const scene = new THREE.Scene(), camera = new THREE.Camera(), mesh = new THREE.Mesh(geometry,trace);
  mesh.frustumCulled=false;
  scene.add(mesh);
  let traceTarget, output, active=false, traced=false;
  const target = (width,height,filter=THREE.NearestFilter) => new THREE.WebGLRenderTarget(width,height,{
    type:THREE.HalfFloatType,depthBuffer:false,minFilter:filter,magFilter:filter,
  });

  function pass({renderer,camera:view,resolution,mainColorTexture,depthTexture}) {
    traced=false;
    if (!active || !depthTexture || !mainColorTexture || !view.isPerspectiveCamera) return;
    const {x:width,y:height}=resolution;
    const halfWidth=Math.ceil(width/2), halfHeight=Math.ceil(height/2);
    traceTarget ??= target(halfWidth,halfHeight);
    traceTarget.setSize(halfWidth,halfHeight);
    uniforms.uColor.value=mainColorTexture;
    uniforms.uDepth.value=depthTexture;
    uniforms.uProjection.value.copy(view.projectionMatrix);
    uniforms.uInverseProjection.value.copy(view.projectionMatrixInverse);
    uniforms.uViewUp.value.set(0,1,0).transformDirection(view.matrixWorldInverse);
    uniforms.uNear.value=view.near;
    uniforms.uSize.value.set(width,height);
    uniforms.uTraceSize.value.set(halfWidth,halfHeight);
    uniforms.uTrace.value=null;
    uniforms.uBloom.value=null;
    draw(renderer,trace,traceTarget);
    traced=true;
  }

  function compositePass({renderer,resolution,colorTexture,bloomTexture}) {
    if (!active || !traced) return;
    traced=false;
    const {x:width,y:height}=resolution;
    output ??= target(width,height,THREE.LinearFilter);
    output.setSize(width,height);
    uniforms.uColor.value=colorTexture;
    uniforms.uTrace.value=traceTarget.texture;
    uniforms.uBloom.value=bloomTexture;
    uniforms.uBloomAvailable.value=Number(Boolean(bloomTexture));
    draw(renderer,composite,output);
    return output;
  }

  function draw(renderer,material,writeTarget) {
    const previous=renderer.getRenderTarget(), autoClear=renderer.autoClear;
    try {
      renderer.autoClear=false;
      mesh.material=material;
      renderer.setRenderTarget(writeTarget);
      renderer.render(scene,camera);
    } finally {
      renderer.setRenderTarget(previous);
      renderer.autoClear=autoClear;
    }
  }
  function release() {
    traceTarget?.dispose();
    output?.dispose();
    traceTarget=output=undefined;
    traced=false;
    uniforms.uColor.value=uniforms.uDepth.value=uniforms.uTrace.value=uniforms.uBloom.value=null;
  }
  let prewarmed = false;
  function prewarm(renderer) {
    if (prewarmed || !renderer || typeof renderer.compile !== 'function') return true;
    const previous = renderer.getRenderTarget?.() ?? null;
    const tiny = target(1, 1);
    try {
      renderer.setRenderTarget?.(tiny);
      mesh.material = trace;
      renderer.compile(scene, camera);
      mesh.material = composite;
      renderer.compile(scene, camera);
      mesh.material = trace;
    } catch {
      // ignore mock/headless renderer compile errors
    } finally {
      renderer.setRenderTarget?.(previous);
      tiny.dispose();
    }
    prewarmed = true;
    return true;
  }
  return {
    pass,compositePass,
    prewarm,
    prepare(quality,visible) {
      active=reflectionTier(quality) && visible;
      if (!active) release();
      return active;
    },
    release,
    dispose() {
      release();
      geometry.dispose();
      trace.dispose();
      composite.dispose();
    },
  };
}
