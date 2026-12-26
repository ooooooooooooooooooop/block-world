import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BOOT_ORCHESTRATOR_STATUS,
  BOOT_STAGE_STATUS,
  createBootOrchestrator,
} from '../src/app/boot-orchestrator.mjs';
import { createHudPresenter } from '../src/app/hud-presenter.mjs';
import { prefetchExternalTextureManifest } from '../src/pixel-surfaces.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const appSrc = readFileSync(path.join(ROOT, 'src', 'app.mjs'), 'utf8');

function extractBootBody(src) {
  const start = src.indexOf('async function boot(){');
  assert.ok(start >= 0, 'Expected async function boot() in src/app.mjs');
  return src.slice(start);
}

test('L5 wire #1: app.mjs imports createBootOrchestrator, createHudPresenter, and prefetchExternalTextureManifest', () => {
  assert.match(
    appSrc,
    /import\s*\{[^}]*\bcreateBootOrchestrator\b[^}]*\}\s*from\s*['"]\.\/app\/boot-orchestrator\.mjs['"]/,
    'src/app.mjs must import createBootOrchestrator from ./app/boot-orchestrator.mjs',
  );
  assert.match(
    appSrc,
    /import\s*\{[^}]*\bcreateHudPresenter\b[^}]*\}\s*from\s*['"]\.\/app\/hud-presenter\.mjs['"]/,
    'src/app.mjs must import createHudPresenter from ./app/hud-presenter.mjs',
  );
  assert.match(
    appSrc,
    /import\s*\{[^}]*\bprefetchExternalTextureManifest\b[^}]*\}\s*from\s*['"]\.\/pixel-surfaces\.mjs['"]/,
    'src/app.mjs must import prefetchExternalTextureManifest from ./pixel-surfaces.mjs',
  );
  assert.doesNotMatch(
    appSrc,
    /\bnew\s+(?:[A-Za-z_$][\w$]*\s*\.\s*)*PointLight\b/,
    'src/app.mjs must keep zero PointLight allocations',
  );
});

test('L5 wire #2: boot() orchestrates non-blocking background DAG stages via createBootOrchestrator after scheduleTick()', () => {
  const bootBody = extractBootBody(appSrc);

  const idxPrefetchTex = bootBody.indexOf("prefetchExternalTextureManifest('./data/texture-manifest.json')");
  const idxManifest = bootBody.indexOf("const manifestPromise=loadJson('./data/world-manifest.json');");
  const idxTick = bootBody.indexOf('scheduleTick();');
  const idxCreateOrchestrator = bootBody.indexOf('bootOrchestrator=createBootOrchestrator({navigationStartMs:0});');
  const idxBgPromise = bootBody.indexOf('backgroundSystemsPromise=(async()=>{');
  const idxEnvStage = bootBody.indexOf("bootOrchestrator.registerStage('env-integrity'");
  const idxTexStage = bootBody.indexOf("bootOrchestrator.registerStage('texture-prefetch'");
  const idxEcoStage = bootBody.indexOf("bootOrchestrator.registerStage('economy-init'");
  const idxAudioStage = bootBody.indexOf("bootOrchestrator.registerStage('audio-lazy'");
  const idxHudStage = bootBody.indexOf("bootOrchestrator.registerStage('hud-and-overlays'");
  const idxRunAll = bootBody.indexOf('await bootOrchestrator.runAll()');

  assert.ok(idxPrefetchTex > 0 && idxPrefetchTex < idxManifest, 'T=0ms texture manifest warmup must use prefetchExternalTextureManifest before manifestPromise');
  assert.ok(idxCreateOrchestrator > idxTick, 'bootOrchestrator must be instantiated after scheduleTick()');
  assert.ok(idxBgPromise > idxCreateOrchestrator, 'backgroundSystemsPromise must launch right after bootOrchestrator creation');
  assert.ok(idxEnvStage > idxBgPromise, 'env-integrity stage must be registered in backgroundSystemsPromise');
  assert.ok(idxTexStage > idxBgPromise, 'texture-prefetch stage must be registered in backgroundSystemsPromise');
  assert.ok(idxEcoStage > idxBgPromise, 'economy-init stage must be registered in backgroundSystemsPromise');
  assert.ok(idxAudioStage > idxBgPromise, 'audio-lazy stage must be registered in backgroundSystemsPromise');
  assert.ok(idxHudStage > idxAudioStage, 'hud-and-overlays stage must be registered after audio-lazy');
  assert.ok(idxRunAll > idxHudStage, 'bootOrchestrator.runAll() must execute after all stages are registered');

  // Disposal on pagehide
  assert.match(appSrc, /bootOrchestrator\?\.dispose\?\.\(\)/, 'pagehide cleanup must dispose bootOrchestrator');
});

test('L5 wire #3: app.mjs wires createHudPresenter building-plate slot for 500ms tick, photography clear, and pagehide dispose', () => {
  assert.match(appSrc, /hudPresenter=createHudPresenter\(\{minIntervalMs:500\}\)/);
  assert.match(appSrc, /hudPresenter\.registerSlot\('building-plate'/);

  // Photography mode clears HUD immediately via hudPresenter.present({ photography: true }, ...)
  const enterPhotoMatch = appSrc.match(/function enterPhoto\([\s\S]*?\n\}/);
  assert.ok(enterPhotoMatch, 'Expected enterPhoto() in src/app.mjs');
  assert.match(
    enterPhotoMatch[0],
    /hudPresenter\.present\(\{photography:true\}/,
    'enterPhoto() must clear HUD slots immediately via hudPresenter.present({ photography: true }, now)',
  );

  // 500ms HUD tick drives building-plate via hudPresenter.present({ hidden: !session.started || session.photography, ... }, now)
  const tickMatch = appSrc.match(/function tick\(rafTimestamp\)\{[\s\S]*?\n\}/);
  assert.ok(tickMatch, 'Expected function tick(rafTimestamp) in src/app.mjs');
  assert.match(
    tickMatch[0],
    /hudPresenter\.present\(\{hidden:!session\.started\|\|session\.photography,building:nearbyBuilding,locale:getLocale\(\)\},now\)/,
    '500ms HUD tick must drive hudPresenter.present({ hidden: !session.started || session.photography, ... }, now)',
  );

  // Disposal on pagehide
  assert.match(appSrc, /hudPresenter\?\.dispose\?\.\(\)/, 'pagehide cleanup must dispose hudPresenter');
});

test('L5 wire #4 behavioral: background DAG degrades non-critical failures safely and stays single-run idempotent', async () => {
  const orch = createBootOrchestrator();
  let hudMounted = false;
  let audioRuns = 0;

  orch.registerStage('env-integrity', {
    critical: false,
    run: async () => ({ verified: true, count: 12 }),
  });
  orch.registerStage('texture-prefetch', {
    critical: false,
    run: async () => {
      throw new Error('offline texture manifest');
    },
  });
  orch.registerStage('economy-init', {
    critical: false,
    run: async () => ({ ready: true }),
  });
  orch.registerStage('audio-lazy', {
    critical: false,
    run: async () => {
      audioRuns += 1;
      throw new Error('audio context blocked');
    },
  });
  orch.registerStage('hud-and-overlays', {
    dependsOn: ['economy-init', 'audio-lazy'],
    critical: true,
    run: () => {
      hudMounted = true;
      return { ready: true };
    },
  });

  const [s1, s2] = await Promise.all([orch.runAll(), orch.runAll()]);
  assert.equal(s1, s2, 'concurrent runAll() calls must share single-run result');
  assert.equal(s1.ok, true, 'non-critical failures must not fail boot orchestrator');
  assert.equal(s1.degraded, true);
  assert.equal(s1.status, BOOT_ORCHESTRATOR_STATUS.DEGRADED);
  assert.equal(hudMounted, true, 'hud-and-overlays must still mount when audio-lazy degrades');
  assert.equal(s1.stages['hud-and-overlays'].status, BOOT_STAGE_STATUS.DONE);
  assert.equal(s1.stages['audio-lazy'].status, BOOT_STAGE_STATUS.FAILED);
  assert.equal(s1.stages['texture-prefetch'].status, BOOT_STAGE_STATUS.FAILED);
  assert.equal(audioRuns, 1);

  orch.dispose();
  assert.equal(orch.getSnapshot().disposed, true);
});

test('L5 wire #5 behavioral: hudPresenter building-plate slot deduplicates 500ms ticks, reacts to locale change, clears in photography mode, and disposes cleanly', () => {
  const calls = [];
  const hudMock = {
    updateBuildingPlate(info) {
      calls.push(info);
    },
  };

  const presenter = createHudPresenter({ minIntervalMs: 500 });
  presenter.registerSlot('building-plate', {
    signature: (snap) => ({ building: snap?.building ?? null, locale: snap?.locale ?? '' }),
    render: (snap) => hudMock.updateBuildingPlate(snap?.building ?? null),
    clear: () => hudMock.updateBuildingPlate(null),
  });

  const buildingA = { buildingName: '平和堂商厦', buildingKind: 'mixed-use' };

  // 1. Initial render
  presenter.present({ hidden: false, building: buildingA, locale: 'zh-CN' }, 1000);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].buildingName, '平和堂商厦');

  // 2. Same building & locale after 500ms -> zero redundant updates
  presenter.present({ hidden: false, building: { ...buildingA }, locale: 'zh-CN' }, 1600);
  assert.equal(calls.length, 1);

  // 3. Locale switch with same building -> triggers re-render
  presenter.present({ hidden: false, building: { ...buildingA }, locale: 'en' }, 2200);
  assert.equal(calls.length, 2);

  // 4. Enter photography mode inside throttle window -> immediate clear
  presenter.present({ photography: true }, 2250);
  assert.equal(calls.length, 3);
  assert.equal(calls[2], null);

  // 5. Stay in photography mode -> idempotent, zero duplicate clears
  presenter.present({ photography: true }, 2300);
  assert.equal(calls.length, 3);

  // 6. Exit photography mode -> immediate recovery
  presenter.present({ hidden: false, building: buildingA, locale: 'en' }, 2350);
  assert.equal(calls.length, 4);
  assert.equal(calls[3].buildingName, '平和堂商厦');

  // 7. Dispose -> safe no-op afterwards
  presenter.dispose();
  presenter.present({ hidden: false, building: { buildingName: '贾谊故居' }, locale: 'zh-CN' }, 3000);
  assert.equal(calls.length, 4);
  assert.equal(presenter.getSnapshot().disposed, true);
});

test('L5 wire #6 behavioral: prefetchExternalTextureManifest deduplicates concurrent manifest fetches', async () => {
  let fetchCount = 0;
  const fakeFetcher = async (url) => {
    fetchCount += 1;
    if (String(url).includes('texture-manifest.json')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          schemaVersion: 1,
          atlas: {},
          facades: [],
          surfaces: [],
        }),
      };
    }
    return { ok: false, status: 404 };
  };

  const [m1, m2] = await Promise.all([
    prefetchExternalTextureManifest('./data/texture-manifest.json', { fetcher: fakeFetcher }),
    prefetchExternalTextureManifest('./data/texture-manifest.json', { fetcher: fakeFetcher }),
  ]);

  assert.equal(fetchCount, 1, 'concurrent prefetchExternalTextureManifest calls must issue a single HTTP request');
  assert.equal(m1?.schemaVersion, 1);
  assert.equal(m2?.schemaVersion, 1);
});
