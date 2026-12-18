import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import {
  createG4SimplifiedGI,
  G4_GI_TRACE_SHADER,
  G4_GI_DENOISE_SHADER,
  G4_GI_COMPOSITE_SHADER,
} from '../src/g4-simplified-gi.mjs';
import {
  createScreenSpaceReflections,
  ssrTraceShader,
} from '../src/screen-space-reflections.mjs';
import { createRenderPipeline } from '../src/render-pipeline.mjs';
import { createG4TaaTiltShift } from '../src/g4-taa-tiltshift.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(__dirname, '../src');

const TARGET_FILES = [
  'g4-simplified-gi.mjs',
  'screen-space-reflections.mjs',
  'render-pipeline.mjs',
  'g4-taa-tiltshift.mjs',
];

function readSource(filename) {
  return fs.readFileSync(path.join(SRC_DIR, filename), 'utf8');
}

// JS mirror of GLSL sanitizeRgb(vec3 c, float hi) using IEEE 754 comparisons
function sanitizeRgbJs(c, hi = 64.0) {
  return [
    c[0] >= 0.0 && c[0] <= hi ? c[0] : 0.0,
    c[1] >= 0.0 && c[1] <= hi ? c[1] : 0.0,
    c[2] >= 0.0 && c[2] <= hi ? c[2] : 0.0,
  ];
}

test('IEEE 754 sanitizeRgb semantics reject NaN, +/-Infinity, negative, and >hi values while preserving valid HDR', () => {
  assert.deepEqual(sanitizeRgbJs([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY], 64.0), [0, 0, 0]);
  assert.deepEqual(sanitizeRgbJs([-0.01, 64.01, 0.0], 64.0), [0, 0, 0]);
  assert.deepEqual(sanitizeRgbJs([0.0, 12.5, 64.0], 64.0), [0.0, 12.5, 64.0]);
});

test('all 4 postfx shader modules forbid WebGL1-incompatible isnan/isinf and add zero PointLight/rAF', () => {
  for (const file of TARGET_FILES) {
    const src = readSource(file);
    assert.doesNotMatch(src, /\bisnan\s*\(/, `${file} must not use WebGL1-incompatible isnan()`);
    assert.doesNotMatch(src, /\bisinf\s*\(/, `${file} must not use WebGL1-incompatible isinf()`);
    assert.doesNotMatch(src, /\bPointLight\b/, `${file} must not introduce PointLight`);
    assert.doesNotMatch(src, /\brequestAnimationFrame\b/, `${file} must not introduce requestAnimationFrame`);
    assert.match(src, /vec3\s+sanitizeRgb\s*\(\s*vec3\s+c\s*,\s*float\s+hi\s*\)/, `${file} must define sanitizeRgb(vec3, float)`);
  }
});

test('g4-simplified-gi guards viewPoint w-divide, clamps reconstructNormal UVs, and sanitizes GI outputs', () => {
  assert.match(G4_GI_TRACE_SHADER, /float\s+safeW\s*=\s*abs\(position\.w\)\s*>\s*1e-5/);
  assert.match(G4_GI_TRACE_SHADER, /return\s+position\.xyz\s*\/\s*safeW;/);
  assert.match(G4_GI_TRACE_SHADER, /vec2\s+uvMin\s*=\s*vec2\(0\.5\)\s*\*\s*texelSize;/);
  assert.match(G4_GI_TRACE_SHADER, /vec2\s+uvMax\s*=\s*vec2\(1\.0\)\s*-\s*vec2\(0\.5\)\s*\*\s*texelSize;/);
  assert.match(G4_GI_TRACE_SHADER, /clamp\(uv\s*-\s*vec2\(texelSize\.x,\s*0\.0\),\s*uvMin,\s*uvMax\)/);
  assert.match(G4_GI_TRACE_SHADER, /sanitizeRgb\(mix\(bounceRgb,\s*bounceRgb\s*\+\s*skyBounce,\s*probeMix\),\s*64\.0\)/);
  assert.match(G4_GI_DENOISE_SHADER, /sanitizeRgb\(sum\s*\/\s*max\(weightSum,\s*1e-5\),\s*64\.0\)/);
  assert.match(G4_GI_COMPOSITE_SHADER, /sanitizeRgb\(base\.rgb,\s*64\.0\)/);
  assert.match(G4_GI_COMPOSITE_SHADER, /sanitizeRgb\(weightSum\s*>\s*0\.001\s*\?\s*giSum\s*\/\s*weightSum\s*:\s*vec3\(0\.0\),\s*64\.0\)/);

  const gi = createG4SimplifiedGI({ addPass: () => () => {} }, { quality: 'high' });
  try {
    assert.equal(gi.evidence().active, true);
    assert.equal(gi.evidence().allocatedBytes, 0);
  } finally {
    gi.dispose();
  }
});

test('screen-space-reflections guards viewPoint safeW, separation safe denominator, and sanitizes reflection samples', () => {
  const src = readSource('screen-space-reflections.mjs');
  assert.match(ssrTraceShader, /float\s+safeW\s*=\s*abs\(position\.w\)\s*>\s*1e-5/);
  assert.match(ssrTraceShader, /return\s+position\.xyz\s*\/\s*safeW;/);
  assert.match(ssrTraceShader, /float\s+safeInv\s*=\s*abs\(inverseDepth\)\s*>\s*1e-4/);
  assert.match(ssrTraceShader, /return\s+1\.0\/safeInv-viewDepth\(uv\);/);
  assert.match(src, /sanitizeRgb\(texture2D\(uColor,hit\.xy\)\.rgb,\s*64\.0\)/);
  assert.match(src, /sanitizeRgb\(texture2D\(uBloom,hit\.xy\)\.rgb,\s*64\.0\)/);
  assert.match(src, /gl_FragColor\.rgb\s*=\s*sanitizeRgb\(mix\(base\.rgb,reflected,strength\*hit\.a\),\s*64\.0\);/);

  const ssr = createScreenSpaceReflections();
  try {
    assert.equal(ssr.prepare('high', true), true);
  } finally {
    ssr.dispose();
  }
});

test('render-pipeline sanitizes bloomDown tap, upsample, and composite scene/bloom inputs at runtime', () => {
  let bound = null;
  const fragments = [];
  const renderInfo = { calls: 0 };
  const renderer = {
    info: { render: renderInfo, autoReset: true, reset() { renderInfo.calls = 0; } },
    autoClear: true,
    toneMapping: THREE.ACESFilmicToneMapping,
    toneMappingExposure: 1.0,
    capabilities: { maxSamples: 4 },
    extensions: { has: () => true },
    getContext: () => ({
      FRAMEBUFFER: 1,
      FRAMEBUFFER_COMPLETE: 2,
      getExtension: () => null,
      checkFramebufferStatus: () => 2,
    }),
    getDrawingBufferSize: (size) => size.set(320, 180),
    getRenderTarget: () => bound,
    setRenderTarget(target) { bound = target; },
    render(scene) {
      renderInfo.calls += 1;
      const frag = scene.children[0]?.material?.fragmentShader;
      if (frag) fragments.push(frag);
    },
  };

  const pipeline = createRenderPipeline(renderer);
  try {
    const ok = pipeline.render(new THREE.Scene(), new THREE.PerspectiveCamera(), { quality: 'high', hour: 22 });
    assert.equal(ok, true);
    assert.ok(fragments.length >= 12, 'expected bloomDown, bloomUp, and composite shader passes');
    for (const frag of fragments) {
      assert.match(frag, /sanitizeRgb\(/);
      assert.doesNotMatch(frag, /\bisnan\s*\(|\bisinf\s*\(/);
    }
    const downFrag = fragments[0];
    const compositeFrag = fragments.at(-1);
    assert.match(downFrag, /vec3\s+rgb=sanitizeRgb\(texture2D\(source,screenUv\+offset\*texel\)\.rgb,\s*64\.0\);/);
    assert.match(compositeFrag, /rgb\+=strength\*sanitizeRgb\(texture2D\(bloom,screenUv\)\.rgb,\s*64\.0\);/);
    assert.match(compositeFrag, /gl_FragColor=vec4\(sanitizeRgb\(rgb,\s*64\.0\),1\.0\);/);
  } finally {
    pipeline.dispose();
  }
});

test('g4-taa-tiltshift sanitizes current, history, and final outputs written to historyTargets', () => {
  let passFn = null;
  const fragments = [];
  let currentTarget = null;
  const mainTarget = new THREE.WebGLRenderTarget(160, 90, {
    type: THREE.HalfFloatType,
    colorSpace: THREE.LinearSRGBColorSpace,
    depthBuffer: true,
    depthTexture: new THREE.DepthTexture(160, 90),
  });
  const renderer = {
    autoClear: true,
    getRenderTarget: () => currentTarget,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget(target) { currentTarget = target; },
    render(scene) {
      const frag = scene.children[0]?.material?.fragmentShader;
      if (frag) fragments.push(frag);
    },
  };
  const pipeline = {
    addPass(_stage, fn) {
      passFn = fn;
      return () => { passFn = null; };
    },
  };

  const taa = createG4TaaTiltShift(pipeline, {
    quality: 'high',
    taaEnabled: true,
    tiltShiftEnabled: true,
    tiltShiftMode: 'always',
  });
  try {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 500);
    camera.updateMatrixWorld();
    const out = passFn({
      renderer,
      scene: new THREE.Scene(),
      camera,
      mainTarget,
      mainColorTexture: mainTarget.texture,
      depthTexture: mainTarget.depthTexture,
      resolution: new THREE.Vector2(160, 90),
      colorTexture: mainTarget.texture,
      colorTarget: mainTarget,
    });
    assert.ok(out?.isWebGLRenderTarget);
    assert.equal(fragments.length, 2);

    const [taaFrag, tiltFrag] = fragments;
    assert.match(taaFrag, /vec3\s+currentRgb\s*=\s*sanitizeRgb\(currentSample\.rgb,\s*64\.0\);/);
    assert.match(taaFrag, /vec3\s+historyRgb\s*=\s*sanitizeRgb\(texture2D\(historyColor,\s*prevUv\)\.rgb,\s*64\.0\);/);
    assert.match(taaFrag, /vec3\s+resolved\s*=\s*sanitizeRgb\(mix\(currentRgb,\s*clampedHistoryRgb,\s*adaptiveBlend\),\s*64\.0\);/);
    assert.match(taaFrag, /resolved\s*=\s*sanitizeRgb\(robustSharpen\(resolved,\s*unjitteredUv\),\s*64\.0\);/);
    assert.match(tiltFrag, /vec3\s+centerRgb\s*=\s*sanitizeRgb\(centerSample\.rgb,\s*64\.0\);/);
    assert.match(tiltFrag, /accum\s*\+=\s*sanitizeRgb\(texture2D\(sourceColor,\s*tapUv\)\.rgb,\s*64\.0\);/);
    for (const frag of fragments) {
      assert.doesNotMatch(frag, /\bisnan\s*\(|\bisinf\s*\(/);
    }
  } finally {
    taa.dispose();
    mainTarget.depthTexture.dispose();
    mainTarget.dispose();
  }
});
