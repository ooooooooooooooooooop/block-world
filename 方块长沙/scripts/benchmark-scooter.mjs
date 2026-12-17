import {writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';
import {resolveChromiumPath, resolvePlaywrightPath} from './run-browser-tests.mjs';

const {values: {out}} = parseArgs({options: {out: {type: 'string'}}});
const require = createRequire(import.meta.url);
const {chromium} = require(resolvePlaywrightPath() || 'playwright');
const native = (process.env.BROWSER_QA_NATIVE_GPU ?? (process.platform === 'win32' ? '1' : '0')) === '1';
const gpuArgs = native
  ? ['--use-gl=angle', '--use-angle=d3d11', '--disable-software-rasterizer']
  : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
const browser = await chromium.launch({executablePath: resolveChromiumPath() || undefined,
  args: ['--enable-webgl', '--ignore-gpu-blocklist', ...gpuArgs]});

const origin = 'http://scooter-benchmark.test';
const viewport = {width: 640, height: 480};
let result;
try {
  const page = await browser.newPage({viewport, deviceScaleFactor: 1});
  // Load the working-tree modules in a real browser without a build or local server.
  await page.route(`${origin}/**`, async route => {
    const {pathname} = new URL(route.request().url());
    if (pathname === '/') {
      return route.fulfill({contentType: 'text/html', body: `<!doctype html><script type="importmap">
        {"imports":{"three":"/node_modules/three/build/three.module.js",
        "three/addons/":"/node_modules/three/examples/jsm/"}}</script>`});
    }
    if (!/^\/(?:src|node_modules\/three\/(?:build|examples\/jsm))\/(?:[\w-]+\/)*[\w.-]+\.(?:mjs|js)$/.test(pathname)) {
      return route.abort();
    }
    return route.fulfill({contentType: 'text/javascript',
      path: fileURLToPath(new URL(`..${pathname}`, import.meta.url))});
  });
  await page.goto(origin);
  result = await page.evaluate(async ({width, height}) => {
    const [THREE, {makeBlockPerson}, {createScooterModel, SCOOTER_PART_IDS: parts},
      {stepScooter}, {createDefaultVehicleMotion, FIXED_PHYSICS_STEP: step}] = await Promise.all([
      import('three'), import('/src/character.mjs'), import('/src/scooter-model.mjs'),
      import('/src/bike-motion.mjs'), import('/src/scooter-contract.mjs'),
    ]);
    function check(condition, message) {
      if (!condition) throw new Error(message);
    }

    const renderer = new THREE.WebGLRenderer({antialias: true});
    renderer.setSize(width, height);
    document.body.append(renderer.domElement);
    const gl = renderer.getContext();
    const gpuInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = {renderer: gl.getParameter(gpuInfo?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
      version: gl.getParameter(gl.VERSION)};
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / height, .1, 40);
    camera.position.set(3.4, 2.1, 4.6);
    camera.lookAt(0, .85, 0);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x827969, 2));
    const rider = makeBlockPerson();
    scene.add(rider.root);
    const scooter = createScooterModel();
    const stock = {modelId: 'scooter'};
    const full = {...stock, paint: parts.blue, horn: parts.horn, rear: parts.delivery,
      front: parts.basket, wind: parts.wind};
    const alternate = {...full, paint: parts.red, rear: parts.utility};
    const coveredParts = [...new Set([full, alternate].flatMap(loadout =>
      Object.values(loadout).filter(value => value !== stock.modelId)))];
    check(coveredParts.length === 7 && Object.values(parts).every(part => coveredParts.includes(part)),
      'Loadouts must cover all seven scooter part SKUs');

    function sample() {
      renderer.render(scene, camera);
      let pointLights = 0;
      scene.traverse(object => { if (object.isPointLight) pointLights++; });
      return {drawCalls: renderer.info.render.calls, gpuGeometries: renderer.info.memory.geometries,
        pointLights, shaderPrograms: renderer.info.programs.length};
    }
    function resources(root) {
      const sets = {geometries: new Set(), materials: new Set(), instanceBatches: new Set()};
      root.traverse(object => {
        if (!object.isMesh) return;
        sets.geometries.add(object.geometry);
        for (const material of [object.material].flat()) sets.materials.add(material);
        if (object.isInstancedMesh) sets.instanceBatches.add(object);
      });
      return sets;
    }

    const frameDt = 1 / 60;
    const stepsPerFrame = Math.round(frameDt / step);
    const command = {forward: 1, right: .22, run: true};
    const motionOptions = {wet: true};
    function summary(batches, count) {
      batches.sort((a, b) => a - b);
      const at = rank => batches[Math.ceil(rank * batches.length) - 1];
      return {samples: batches.length * count, batchSize: count,
        mean: batches.reduce((sum, ms) => sum + ms, 0) / batches.length,
        p50BatchMean: at(.50), p95BatchMean: at(.95)};
    }
    function measureRide(loaded) {
      const tickBatchSize = 1000, frameBatchSize = 16, batchCount = 20;
      let motion = createDefaultVehicleMotion('scooter');
      function tick() {
        motion = stepScooter(motion, command, step, motionOptions);
        return motion.distance;
      }
      function frame() {
        let distance = 0;
        for (let i = 0; i < stepsPerFrame; i++) distance += tick();
        scooter.update({...motion, distance, loaded, dt: frameDt, wetness: 1});
        rider.pose({mode: 'scooter', dt: frameDt, speed: motion.speed, steer: motion.steer,
          bikePitch: motion.pitch, bikeLean: motion.lean});
      }
      for (let i = 0; i < 80; i++) {
        frame();
        renderer.render(scene, camera);
      }
      gl.finish();
      const tickTimes = [], frameUpdateTimes = [], frameRenderTimes = [];
      for (let batch = 0; batch < batchCount; batch++) {
        let started = performance.now();
        for (let i = 0; i < tickBatchSize; i++) tick();
        tickTimes.push((performance.now() - started) / tickBatchSize);
        started = performance.now();
        for (let i = 0; i < tickBatchSize; i++) frame();
        frameUpdateTimes.push((performance.now() - started) / tickBatchSize);
        started = performance.now();
        for (let i = 0; i < frameBatchSize; i++) {
          frame();
          renderer.render(scene, camera);
        }
        frameRenderTimes.push((performance.now() - started) / frameBatchSize);
        gl.finish();
      }
      check(motion.speed > 0, 'Scooter physics did not advance');
      return {fixedStep120HzMs: summary(tickTimes, tickBatchSize),
        update60HzMsPerFrame: summary(frameUpdateTimes, tickBatchSize),
        updateAndRender60HzMsPerFrame: summary(frameRenderTimes, frameBatchSize)};
    }

    try {
      rider.pose({mode: 'idle'});
      const idle = sample();
      scene.add(scooter.root);
      scooter.setLoadout(stock);
      rider.pose({mode: 'scooter'});
      const riding = sample();
      const stockCpu = measureRide(false);
      scooter.setLoadout(full);
      scooter.update({loaded: true});
      const fullyEquipped = sample();
      const fullCpu = measureRide(true);
      scooter.setLoadout(alternate);
      const fullyEquippedAlternate = sample();

      const original = resources(scooter.root);
      const disposals = new Map(Object.values(original).flatMap(set => [...set]).map(resource => [resource, 0]));
      for (const resource of disposals.keys()) {
        resource.addEventListener('dispose', () => disposals.set(resource, disposals.get(resource) + 1));
      }
      const swaps = 50;
      let peakGpuGeometries = fullyEquippedAlternate.gpuGeometries;
      for (let i = 0; i < swaps; i++) {
        scooter.setLoadout([stock, full, alternate][i % 3]);
        scooter.update({loaded: true, boxOpen: i % 2, speed: 6, dt: frameDt, wetness: 1});
        const current = resources(scooter.root);
        for (const [kind, set] of Object.entries(current)) {
          check(set.size === original[kind].size && [...set].every(resource => original[kind].has(resource)),
            `Swap ${i + 1} replaced or added ${kind}`);
        }
        const rendered = sample();
        check(rendered.pointLights === idle.pointLights, `Swap ${i + 1} changed PointLight count`);
        peakGpuGeometries = Math.max(peakGpuGeometries, rendered.gpuGeometries);
      }
      check([...disposals.values()].every(count => count === 0), 'A swap disposed a retained resource');
      check(peakGpuGeometries === fullyEquipped.gpuGeometries, 'GPU geometry count grew during swaps');

      rider.pose({mode: 'idle'});
      scooter.park();
      const dismountedParked = sample();
      check(scene.getObjectByName('parked-scooter') && dismountedParked.drawCalls > idle.drawCalls,
        'A parked scooter must be visible before cleanup');
      scooter.dispose();
      const recovered = sample();
      check(!scooter.root.parent && !scene.getObjectByName('parked-scooter'), 'Scooter stayed in the scene after disposal');
      const disposalCounts = Object.fromEntries(Object.entries(original).map(([kind, set]) => {
        const remaining = [...set].filter(resource => disposals.get(resource) === 0).length;
        const disposedExactlyOnce = [...set].filter(resource => disposals.get(resource) === 1).length;
        check(disposedExactlyOnce === set.size, `${kind} did not all receive exactly one disposal`);
        return [kind, {tracked: set.size, disposedExactlyOnce, remaining}];
      }));

      const states = {idle, riding, fullyEquipped, fullyEquippedAlternate, dismountedParked, recovered};
      const samples = Object.fromEntries(Object.entries(states).map(([name, metrics]) => {
        const deltaFromIdle = Object.fromEntries(Object.entries(metrics).map(([key, value]) => [key, value - idle[key]]));
        check(deltaFromIdle.pointLights === 0, `${name} changed PointLight count`);
        return [name, {...metrics, deltaFromIdle}];
      }));
      check(riding.drawCalls > idle.drawCalls && riding.gpuGeometries > idle.gpuGeometries,
        'Stock scooter did not render');
      check(fullyEquipped.drawCalls > riding.drawCalls && fullyEquippedAlternate.drawCalls > riding.drawCalls,
        'The equipped variants did not render extra batches');
      check(Object.values(samples.recovered.deltaFromIdle).every(delta => delta === 0),
        `Recovery differs from idle: ${JSON.stringify(samples.recovered.deltaFromIdle)}`);
      check(!gl.isContextLost() && gl.getError() === gl.NO_ERROR, 'WebGL reported a rendering error');
      return {threeRevision: THREE.REVISION, gpu, samples, loadouts: {full, alternate}, coveredParts,
        cpu: {stepsPerFrame, stock: stockCpu, fullyEquipped: fullCpu},
        swaps: {count: swaps, peakGpuGeometries, ...disposalCounts}};
    } finally {
      renderer.dispose();
    }
  }, viewport);
} finally {
  await browser.close();
}

const report = {status: 'pass', capturedUtc: new Date().toISOString(), node: process.version,
  browser: browser.version(), viewport, gpuModeRequested: native ? 'native D3D11' : 'SwiftShader',
  methodology: {
    scene: 'Isolated WebGL scene with production rider and scooter models; fixed camera, no city streaming.',
    loadouts: 'Seven available parts across five slots. The two full loadouts cover both paint and rear-box choices.',
    recovery: 'Park on dismount, then dispose the parked scooter to measure the return to idle.',
    cpu: 'Fixed simulation delta; 60 Hz denotes simulated cadence. Frame CPU timing includes JS/driver submission; GPU finish is outside timed batches. Physics timing covers the scooter integrator.',
  }, ...result};
const json = JSON.stringify(report, null, 2) + '\n';
if (out !== undefined) await writeFile(out, json, 'utf8');
process.stdout.write(json);
