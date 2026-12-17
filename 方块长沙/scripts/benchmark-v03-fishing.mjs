import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {
  advanceFishing, castFishing, fishingPhase, graphicsStatus, hookFishing, landFishing,
  openFishingPage, reachFishingBank, streetButton, waitForBite, withFishingBrowser,
} from '../tests/browser-fishing.mjs';

const output = process.env.V03_FISHING_PERF_DIR ||
  'C:/Users/yexue/.t3/userdata/providers/antigravity/ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32/antigravity-acp/brain/3f279de9-5cc4-425a-baaa-944e516fc706/scratch/v03-perf-live';
await mkdir(output, {recursive: true});

async function sample(page, screenshot) {
  const stats = await page.evaluate(async () => {
    const {Scene} = await import('three');
    const oldBefore = Scene.prototype.onBeforeRender;
    const {world} = window.__game;
    let capture;
    Scene.prototype.onBeforeRender = function (renderer) {
      if (!this.getObjectByName('fishing-visuals')) return;
      const root = this.getObjectByName('fishing-visuals');
      const ripples = this.getObjectByName('city-water-local-ripples');
      const objects = [ripples];
      let pointLights = 0, fishingMeshes = 0;
      const fishingGeometries = new Set();
      this.traverse(node => { if (node.isPointLight) pointLights++; });
      root.traverse(node => {
        if (node.isMesh) {
          fishingMeshes++;
          fishingGeometries.add(node.geometry.uuid);
          objects.push(node);
        }
      });
      const calls = {};
      const restore = objects.filter(Boolean).map(node => {
        const old = node.onBeforeRender;
        node.onBeforeRender = function (...args) {
          calls[node.name] = (calls[node.name] ?? 0) + 1;
          return old.apply(this, args);
        };
        return () => { node.onBeforeRender = old; };
      });
      capture = {renderer, pointLights, fishingMeshes, fishingGeometries, calls, restore,
        rippleInstances: ripples?.count ?? 0};
    };
    try {
      world.render();
      if (!capture) throw new Error('Could not sample the game scene');
      return {
        draws: capture.renderer.info.render.calls,
        geometries: capture.renderer.info.memory.geometries,
        textures: capture.renderer.info.memory.textures,
        pointLights: capture.pointLights,
        fishingMeshes: capture.fishingMeshes,
        fishingGeometries: [...capture.fishingGeometries],
        fishingDraws: Object.values(capture.calls).reduce((sum, count) => sum + count, 0),
        byObject: capture.calls,
        rippleInstances: capture.rippleInstances,
      };
    } finally {
      for (const restore of capture?.restore ?? []) restore();
      Scene.prototype.onBeforeRender = oldBefore;
    }
  });
  if (screenshot) await page.screenshot({path: join(output, screenshot)});
  return stats;
}

await withFishingBrowser(async (browser, baseUrl) => {
  const errors = [];
  const page = await openFishingPage(browser, baseUrl, errors, {width: 844, height: 390});
  const gpu = await page.evaluate(() => {
    const gl = document.querySelector('#world').getContext('webgl2');
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    return {vendor: gl.getParameter(info.UNMASKED_VENDOR_WEBGL),
      renderer: gl.getParameter(info.UNMASKED_RENDERER_WEBGL), version: gl.getParameter(gl.VERSION)};
  });
  assert.match(gpu.renderer, /RTX 5080/i);
  await reachFishingBank(page);
  await page.evaluate(() => window.__game.setManualSimulation(true));
  const idle = await sample(page, '01-idle.png');
  await castFishing(page, 1.3);
  await advanceFishing(page, .35);
  const casting = await sample(page, '02-casting.png');
  await waitForBite(page);
  await hookFishing(page);
  await advanceFishing(page, .2);
  const fighting = await sample(page, '03-fighting.png');
  const catchInfo = await landFishing(page);
  const landed = await sample(page, '04-landed.png');
  await streetButton(page, 'exit').click();
  await fishingPhase(page, 'idle');
  const recovered = await sample(page, '05-recovered.png');

  await castFishing(page);
  const nextCast = await sample(page);
  await streetButton(page, 'exit').click();
  const samples = {idle, casting, fighting, landed, recovered, nextCast};
  const report = {capturedUtc: new Date().toISOString(), gpu, viewport: page.viewportSize(),
    quality: 'low', catchInfo, samples, graphicsStatus: await graphicsStatus(page), errors};
  const reportPath = join(output, 'fishing-performance.json');
  await writeFile(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  assert.equal(idle.fishingDraws, 0);
  assert.ok(casting.fishingDraws > 0 && fighting.fishingDraws > 0);
  assert.equal(recovered.fishingDraws, 0);
  assert.equal(recovered.rippleInstances, 0);
  assert.equal(recovered.fishingMeshes, fighting.fishingMeshes, 'the finite rig is retained for reuse');
  assert.deepEqual(nextCast.fishingGeometries, fighting.fishingGeometries);
  for (const sample of Object.values(samples)) assert.equal(sample.pointLights, idle.pointLights);
  assert.deepEqual(report.graphicsStatus, {error: 0, lost: false});
  assert.deepEqual(errors, []);
  console.log('PASS RTX 5080 fishing capture: ' + reportPath);
}, {native: true});
