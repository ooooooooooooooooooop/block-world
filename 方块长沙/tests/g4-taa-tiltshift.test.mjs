import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  createG4TaaTiltShift,
  halton,
  applyProjectionJitter,
  restoreProjectionJitter,
} from '../src/g4-taa-tiltshift.mjs';

function createFixture(options = {}) {
  let pass = null;
  let adds = 0;
  let removes = 0;
  const mainTarget = new THREE.WebGLRenderTarget(120, 80, {
    type: THREE.HalfFloatType,
    colorSpace: THREE.LinearSRGBColorSpace,
    depthBuffer: true,
    depthTexture: new THREE.DepthTexture(120, 80),
  });
  let currentTarget = mainTarget;
  const draws = [];

  const pipeline = {
    addPass(stage, fn, name) {
      assert.equal(stage, 'beforeComposite');
      assert.equal(name, 'g4TaaTiltShift');
      pass = fn;
      adds += 1;
      return () => {
        pass = null;
        removes += 1;
      };
    },
  };

  const renderer = {
    autoClear: true,
    getRenderTarget: () => currentTarget,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    setRenderTarget(target) {
      currentTarget = target;
    },
    render(scene) {
      const material = scene.children[0].material;
      draws.push({
        target: currentTarget,
        material,
        uniforms: {
          currentColor: material.uniforms.currentColor?.value ?? null,
          historyColor: material.uniforms.historyColor?.value ?? null,
          sourceColor: material.uniforms.sourceColor?.value ?? null,
          hasHistory: material.uniforms.hasHistory?.value ?? null,
          historyClampGamma: material.uniforms.historyClampGamma?.value ?? null,
          uIsOrthographic: material.uniforms.uIsOrthographic?.value ?? null,
          uJitterUv: material.uniforms.uJitterUv?.value ? material.uniforms.uJitterUv.value.clone() : null,
        },
      });
    },
  };

  const camera = new THREE.PerspectiveCamera(60, 120 / 80, 0.5, 900);
  camera.position.set(10, 20, 30);
  camera.updateMatrixWorld();

  const context = {
    renderer,
    scene: new THREE.Scene(),
    camera,
    mainTarget,
    mainColorTexture: mainTarget.texture,
    depthTexture: mainTarget.depthTexture,
    resolution: new THREE.Vector2(120, 80),
    colorTexture: mainTarget.texture,
    colorTarget: mainTarget,
  };

  const module = createG4TaaTiltShift(pipeline, options);
  return {
    module,
    pipeline,
    renderer,
    camera,
    mainTarget,
    context,
    draws,
    runPass: () => pass?.(context),
    counts: () => ({ adds, removes }),
  };
}

test('Halton(2,3) jitter sequence and camera projection offset/restore', () => {
  assert.equal(halton(1, 2), 0.5);
  assert.equal(halton(2, 2), 0.25);
  assert.ok(Math.abs(halton(1, 3) - 1 / 3) < 1e-12);

  const { module, camera } = createFixture();
  const originalElements = [...camera.projectionMatrix.elements];
  const originalInvElements = [...camera.projectionMatrixInverse.elements];

  const j1 = module.applyJitter(camera, 200, 100);
  assert.equal(j1.index, 1);
  assert.ok(j1.pixelOffsetX >= -0.5 && j1.pixelOffsetX < 0.5);
  assert.ok(j1.pixelOffsetY >= -0.5 && j1.pixelOffsetY < 0.5);
  assert.ok(Math.abs(j1.ndcOffsetX - (2 * j1.pixelOffsetX) / 200) < 1e-12);
  assert.ok(Math.abs(j1.ndcOffsetY - (2 * j1.pixelOffsetY) / 100) < 1e-12);

  assert.equal(module.restoreJitter(camera), true);
  for (let i = 0; i < 16; i++) {
    assert.ok(Math.abs(camera.projectionMatrix.elements[i] - originalElements[i]) < 1e-12);
    assert.ok(Math.abs(camera.projectionMatrixInverse.elements[i] - originalInvElements[i]) < 1e-12);
  }
  assert.equal(module.restoreJitter(camera), false);

  // Orthographic camera helper check
  const ortho = new THREE.OrthographicCamera(-10, 10, 10, -10, 0.1, 100);
  const orthoSaved = new WeakMap();
  const orthoOrig = [...ortho.projectionMatrix.elements];
  applyProjectionJitter(ortho, 0.01, -0.02, orthoSaved);
  assert.notEqual(ortho.projectionMatrix.elements[12], orthoOrig[12]);
  assert.notEqual(ortho.projectionMatrix.elements[13], orthoOrig[13]);
  restoreProjectionJitter(ortho, orthoSaved);
  for (let i = 0; i < 16; i++) {
    assert.ok(Math.abs(ortho.projectionMatrix.elements[i] - orthoOrig[i]) < 1e-12);
  }

  module.dispose();
});

test('Ping-Pong anti-feedback loop, no mainTarget writeback, and alpha preservation contract', () => {
  const { module, mainTarget, renderer, draws, runPass } = createFixture();

  // Frame 1
  const out1 = runPass();
  assert.ok(out1?.isWebGLRenderTarget);
  assert.notEqual(out1, mainTarget);
  assert.equal(out1.depthBuffer, false);
  assert.equal(out1.texture.type, THREE.HalfFloatType);
  assert.equal(out1.texture.colorSpace, THREE.LinearSRGBColorSpace);

  const draw1 = draws[0];
  assert.equal(draw1.target, out1);
  assert.equal(draw1.uniforms.hasHistory, 0);
  assert.notEqual(draw1.uniforms.historyColor, out1.texture);
  assert.notEqual(draw1.uniforms.currentColor, out1.texture);

  // Frame 2: Ping-Pong swaps targets, reads Frame 1 output as history, writes to the other target
  const out2 = runPass();
  assert.ok(out2?.isWebGLRenderTarget);
  assert.notEqual(out2, out1);
  assert.notEqual(out2, mainTarget);

  const draw2 = draws[1];
  assert.equal(draw2.target, out2);
  assert.equal(draw2.uniforms.hasHistory, 1);
  assert.equal(draw2.uniforms.historyColor, out1.texture);
  assert.notEqual(draw2.uniforms.historyColor, out2.texture);

  // Shader contracts: YCoCg 3x3 variance clipping + consistent unjittered depth + strict raw alpha passthrough
  const frag = draw1.material.fragmentShader;
  assert.match(frag, /invViewProjection/);
  assert.match(frag, /prevViewProjection/);
  assert.match(frag, /historyClampGamma/);
  assert.match(frag, /vec2 unjitteredUv = clamp\(screenUv \+ jitterUv, 0\.0, 1\.0\);/);
  assert.match(frag, /float depth = texture2D\(depthTexture, unjitteredUv\)\.r;/);
  assert.match(frag, /float rawAlpha = texture2D\(currentColor, screenUv\)\.a;/);
  assert.match(frag, /gl_FragColor = vec4\(resolved, rawAlpha\);/);

  // Renderer target and autoClear restored
  assert.equal(renderer.getRenderTarget(), mainTarget);
  assert.equal(renderer.autoClear, true);

  module.dispose();
});

test('Tilt-Shift DoF uses independent output target, preserves alpha, and leaves TAA history clean', () => {
  const { module, mainTarget, draws, runPass } = createFixture({
    tiltShiftEnabled: true,
    focusDistanceMeters: 35,
    apertureFStop: 2.0,
    tiltShiftBlurPx: 8.0,
  });

  const out = runPass();
  assert.equal(draws.length, 2);
  const [taaDraw, tsDraw] = draws;
  assert.notEqual(taaDraw.target, tsDraw.target);
  assert.notEqual(tsDraw.target, mainTarget);
  assert.equal(out, tsDraw.target);
  assert.equal(tsDraw.uniforms.sourceColor, taaDraw.target.texture);
  assert.match(tsDraw.material.fragmentShader, /focusDistanceMeters/);
  assert.match(tsDraw.material.fragmentShader, /apertureFStop/);
  assert.match(tsDraw.material.fragmentShader, /gl_FragColor = vec4\(accum \/ totalWeight, centerSample\.a\)/);

  // 2 Ping-Pong + 1 independent output = 3 targets * 8 bytes * 120 * 80
  const expectedBytes = 3 * 8 * 120 * 80;
  const ev = module.evidence();
  assert.equal(ev.allocatedBytes, expectedBytes);
  assert.equal(ev.bytes, expectedBytes);
  assert.equal(ev.targets, 3);

  module.dispose();
});

test('wantsMsaaDisabled() and allocatedBytes lifecycle across resize, setQuality, setConfig, resetHistory, and dispose', () => {
  const { module, context, runPass, counts } = createFixture();

  // Before first render: no targets allocated yet
  assert.equal(module.wantsMsaaDisabled(), true);
  assert.equal(module.evidence().allocatedBytes, 0);
  assert.equal(module.evidence().bytes, 0);

  // After render at 120x80 with TAA only: 2 Ping-Pong targets * 8 bytes/px
  runPass();
  assert.equal(module.evidence().allocatedBytes, 2 * 8 * 120 * 80);
  assert.equal(module.evidence().hasHistory, true);

  // resetHistory clears hasHistory
  module.resetHistory();
  assert.equal(module.evidence().hasHistory, false);

  // resize updates target dimensions and allocatedBytes
  module.resize(160, 100);
  assert.equal(module.evidence().allocatedBytes, 2 * 8 * 160 * 100);
  context.resolution.set(160, 100);

  // setQuality('low') disables TAA, sets wantsMsaaDisabled() = false, and zeros allocatedBytes
  module.setQuality('low');
  assert.equal(module.wantsMsaaDisabled(), false);
  assert.equal(module.evidence().allocatedBytes, 0);
  assert.equal(module.evidence().bytes, 0);
  assert.deepEqual(counts(), { adds: 1, removes: 1 });

  // Restore to high and render again
  module.setQuality('high');
  assert.equal(module.wantsMsaaDisabled(), true);
  runPass();
  assert.equal(module.evidence().allocatedBytes, 2 * 8 * 160 * 100);

  // Disable TAA via setConfig
  module.setConfig({ taaEnabled: false, tiltShiftEnabled: false });
  assert.equal(module.wantsMsaaDisabled(), false);
  assert.equal(module.evidence().allocatedBytes, 0);

  // Re-enable and dispose -> allocatedBytes strictly 0
  module.setConfig({ taaEnabled: true, tiltShiftEnabled: true });
  runPass();
  assert.equal(module.evidence().allocatedBytes, 3 * 8 * 160 * 100);

  module.dispose();
  assert.equal(module.wantsMsaaDisabled(), false);
  assert.equal(module.evidence().allocatedBytes, 0);
  assert.equal(module.evidence().bytes, 0);
  assert.equal(module.evidence().disposed, true);
});

test('TAA samples depth with unjitteredUv and strictly preserves unjittered pixel alpha across all exits', () => {
  const { module, draws, runPass } = createFixture({ tiltShiftEnabled: true });

  runPass();
  const [taaDraw, tsDraw] = draws;
  const taaFrag = taaDraw.material.fragmentShader;
  const tsFrag = tsDraw.material.fragmentShader;

  // Depth sampling must use the same clamped unjittered UV as color sampling
  assert.match(taaFrag, /vec2 unjitteredUv = clamp\(screenUv \+ jitterUv, 0\.0, 1\.0\);/);
  assert.match(taaFrag, /vec4 currentSample = texture2D\(currentColor, unjitteredUv\);/);
  assert.match(taaFrag, /float depth = texture2D\(depthTexture, unjitteredUv\)\.r;/);
  assert.doesNotMatch(taaFrag, /texture2D\(depthTexture,\s*screenUv\)/);

  // TAA alpha must strictly pass through unjittered pixel alpha at every return/output
  assert.match(taaFrag, /float rawAlpha = texture2D\(currentColor, screenUv\)\.a;/);
  assert.doesNotMatch(taaFrag, /currentSample\.a/);
  const taaAlphaWrites = taaFrag.match(/gl_FragColor\s*=\s*vec4\([^;]+,\s*rawAlpha\);/g) ?? [];
  assert.equal(taaAlphaWrites.length, 3);

  // Tilt-shift pass must strictly pass through centerSample.a from unjittered screenUv
  assert.match(tsFrag, /vec4 centerSample = texture2D\(sourceColor, screenUv\);/);
  const tsAlphaWrites = tsFrag.match(/gl_FragColor\s*=\s*vec4\([^;]+,\s*centerSample\.a\);/g) ?? [];
  assert.equal(tsAlphaWrites.length, 3);

  module.dispose();
});

test('Tilt-Shift DoF distinguishes orthographic and perspective linear depth via uIsOrthographic', () => {
  const { module, context, draws, runPass } = createFixture({
    taaEnabled: false,
    tiltShiftEnabled: true,
    focusDistanceMeters: 40,
    apertureFStop: 2.8,
    tiltShiftBlurPx: 6.0,
  });

  // Perspective camera -> uIsOrthographic = 0.0
  runPass();
  assert.equal(draws.length, 1);
  assert.equal(draws[0].uniforms.uIsOrthographic, 0.0);

  const tsFrag = draws[0].material.fragmentShader;
  assert.match(tsFrag, /uniform float uIsOrthographic;/);
  assert.match(tsFrag, /uIsOrthographic > 0\.5/);
  assert.match(tsFrag, /mix\(uNear, uFar, depth\)/);
  assert.match(
    tsFrag,
    /\(2\.0 \* uNear \* uFar\) \/ max\(uFar \+ uNear - \(depth \* 2\.0 - 1\.0\) \* \(uFar - uNear\), 1e-4\)/,
  );

  // Orthographic camera -> uIsOrthographic = 1.0
  const orthoCamera = new THREE.OrthographicCamera(-50, 50, 50, -50, 1.0, 500.0);
  orthoCamera.position.set(0, 60, 80);
  orthoCamera.updateMatrixWorld();
  context.camera = orthoCamera;

  runPass();
  assert.equal(draws.length, 2);
  assert.equal(draws[1].uniforms.uIsOrthographic, 1.0);

  module.dispose();
});

test('Perspective and Orthographic cameras share identical +uvOffset projection jitter sign', () => {
  const { module } = createFixture();
  const width = 120;
  const height = 80;
  const worldPoint = new THREE.Vector3(12.5, 8.25, -14.0);

  const persp = new THREE.PerspectiveCamera(60, width / height, 0.5, 900);
  persp.position.set(10, 20, 30);
  persp.lookAt(0, 0, 0);
  persp.updateMatrixWorld();

  const ortho = new THREE.OrthographicCamera(-50, 50, 50, -50, 1.0, 500.0);
  ortho.position.set(10, 20, 30);
  ortho.lookAt(0, 0, 0);
  ortho.updateMatrixWorld();

  for (const cam of [persp, ortho]) {
    const ndcUnjittered = worldPoint.clone().project(cam);
    const jitter = module.applyJitter(cam, width, height);
    const ndcJittered = worldPoint.clone().project(cam);

    const deltaUvX = (ndcJittered.x - ndcUnjittered.x) * 0.5;
    const deltaUvY = (ndcJittered.y - ndcUnjittered.y) * 0.5;

    assert.ok(
      Math.abs(deltaUvX - jitter.uvOffsetX) < 1e-6,
      `X mismatch for ${cam.type}: deltaUvX=${deltaUvX}, uvOffsetX=${jitter.uvOffsetX}`,
    );
    assert.ok(
      Math.abs(deltaUvY - jitter.uvOffsetY) < 1e-6,
      `Y mismatch for ${cam.type}: deltaUvY=${deltaUvY}, uvOffsetY=${jitter.uvOffsetY}`,
    );
    assert.equal(module.restoreJitter(cam), true);
  }

  module.dispose();
});

test('Tilt-Shift pass aligns depth sampling via uJitterUv when TAA is active and zeros it when TAA is off', () => {
  const { module, camera, draws, runPass } = createFixture({
    taaEnabled: true,
    tiltShiftEnabled: true,
    focusDistanceMeters: 35,
    apertureFStop: 2.0,
    tiltShiftBlurPx: 8.0,
  });

  const jitter = module.applyJitter(camera, 120, 80);
  runPass();
  module.restoreJitter(camera);

  assert.equal(draws.length, 2);
  const tsDrawTaaOn = draws[1];
  const tsFrag = tsDrawTaaOn.material.fragmentShader;
  assert.match(tsFrag, /uniform vec2 uJitterUv;/);
  assert.match(tsFrag, /clamp\(screenUv \+ uJitterUv, 0\.0, 1\.0\)/);
  assert.doesNotMatch(tsFrag, /texture2D\(depthTexture,\s*screenUv\)/);
  assert.ok(tsDrawTaaOn.uniforms.uJitterUv);
  assert.ok(Math.abs(tsDrawTaaOn.uniforms.uJitterUv.x - jitter.uvOffsetX) < 1e-12);
  assert.ok(Math.abs(tsDrawTaaOn.uniforms.uJitterUv.y - jitter.uvOffsetY) < 1e-12);

  // Disable TAA -> uJitterUv must be (0, 0)
  module.setConfig({ taaEnabled: false, tiltShiftEnabled: true });
  runPass();
  assert.equal(draws.length, 3);
  const tsDrawTaaOff = draws[2];
  assert.ok(tsDrawTaaOff.uniforms.uJitterUv);
  assert.equal(tsDrawTaaOff.uniforms.uJitterUv.x, 0);
  assert.equal(tsDrawTaaOff.uniforms.uJitterUv.y, 0);

  module.dispose();
});

test('End-to-end projection jitter to shader sampling closure hits uv_jittered with residual < 1e-6', () => {
  const { module, draws, context, runPass } = createFixture({
    taaEnabled: true,
    tiltShiftEnabled: true,
    focusDistanceMeters: 35,
    apertureFStop: 2.0,
    tiltShiftBlurPx: 8.0,
  });
  const width = 120;
  const height = 80;
  const worldPoint = new THREE.Vector3(12.5, 8.25, -14.0);

  const persp = new THREE.PerspectiveCamera(60, width / height, 0.5, 900);
  persp.position.set(10, 20, 30);
  persp.lookAt(0, 0, 0);
  persp.updateMatrixWorld();

  const ortho = new THREE.OrthographicCamera(-50, 50, 50, -50, 1.0, 500.0);
  ortho.position.set(10, 20, 30);
  ortho.lookAt(0, 0, 0);
  ortho.updateMatrixWorld();

  for (const cam of [persp, ortho]) {
    const ndcUnjittered = worldPoint.clone().project(cam);
    const p = new THREE.Vector2(
      ndcUnjittered.x * 0.5 + 0.5,
      ndcUnjittered.y * 0.5 + 0.5,
    );

    const jitter = module.applyJitter(cam, width, height);
    const ndcJittered = worldPoint.clone().project(cam);
    const uvJittered = new THREE.Vector2(
      ndcJittered.x * 0.5 + 0.5,
      ndcJittered.y * 0.5 + 0.5,
    );

    context.camera = cam;
    const drawStart = draws.length;
    runPass();
    const taaDraw = draws[drawStart];
    const tsDraw = draws[drawStart + 1];

    const taaFrag = taaDraw.material.fragmentShader;
    const tsFrag = tsDraw.material.fragmentShader;
    assert.match(taaFrag, /vec2 unjitteredUv = clamp\(screenUv \+ jitterUv, 0\.0, 1\.0\);/);
    assert.match(tsFrag, /vec2 depthUv = clamp\(screenUv \+ uJitterUv, 0\.0, 1\.0\);/);

    const jTaa = taaDraw.material.uniforms.jitterUv.value;
    const jTs = tsDraw.uniforms.uJitterUv;
    assert.ok(Math.abs(jTaa.x - jitter.uvOffsetX) < 1e-12);
    assert.ok(Math.abs(jTaa.y - jitter.uvOffsetY) < 1e-12);
    assert.ok(Math.abs(jTs.x - jitter.uvOffsetX) < 1e-12);
    assert.ok(Math.abs(jTs.y - jitter.uvOffsetY) < 1e-12);

    // Output pixel at screenUv = p samples clamp(p + j, 0.0, 1.0)
    const sampledTaaUv = new THREE.Vector2(
      Math.min(1, Math.max(0, p.x + jTaa.x)),
      Math.min(1, Math.max(0, p.y + jTaa.y)),
    );
    const sampledTsUv = new THREE.Vector2(
      Math.min(1, Math.max(0, p.x + jTs.x)),
      Math.min(1, Math.max(0, p.y + jTs.y)),
    );

    const taaResidual = sampledTaaUv.distanceTo(uvJittered);
    const tsResidual = sampledTsUv.distanceTo(uvJittered);
    assert.ok(taaResidual < 1e-6, `TAA residual ${taaResidual} >= 1e-6 for ${cam.type}`);
    assert.ok(tsResidual < 1e-6, `Tilt-Shift residual ${tsResidual} >= 1e-6 for ${cam.type}`);

    assert.equal(module.restoreJitter(cam), true);
  }

  module.dispose();
});
