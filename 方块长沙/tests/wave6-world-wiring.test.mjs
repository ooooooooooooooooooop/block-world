import assert from 'node:assert/strict';
import test from 'node:test';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createWorld } from '../src/world.mjs';
import { VIGNETTE_KINDS } from '../src/old-street-vignettes.mjs';

function makeRenderer(onRender = () => {}) {
  return {
    shadowMap: {},
    xr: { enabled: false },
    capabilities: { getMaxAnisotropy: () => 1 },
    state: { buffers: { depth: { getReversed: () => false } } },
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: (color) => color.setHex(0),
    render: onRender,
    setRenderTarget() {},
    clearDepth() {},
    setPixelRatio() {},
    setSize() {},
    dispose() {},
  };
}

function makeWorldOptions(t, extra = {}) {
  const gradient = { addColorStop() {} };
  const drawing = new Proxy({}, { get: (obj, key) => obj[key] ?? (() => gradient) });
  const prevDoc = globalThis.document;
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => {
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  });

  const start = extra.start ?? { x: 44, z: 120 };
  const makeChunk = (pt, groundY) => {
    const ix = Math.floor(pt.x / 128);
    const iz = Math.floor(pt.z / 128);
    const key = `${ix}_${iz}`;
    return {
      key,
      ix,
      iz,
      terrain: { size: 128, resolution: 17, heights: Array(289).fill(groundY) },
      roads: [
        {
          id: 1,
          kind: 'residential',
          width: 12,
          walkable: true,
          points: [
            [pt.x, groundY, pt.z - 40],
            [pt.x, groundY, pt.z + 40],
          ],
        },
      ],
    };
  };
  const chunks = {};
  const primary = makeChunk(start, extra.groundY ?? 10);
  chunks[primary.key] = primary;
  for (const pt of extra.extraSpawns ?? []) {
    const ch = makeChunk(pt, pt.groundY ?? extra.groundY ?? 10);
    chunks[ch.key] = ch;
  }
  const manifest = {
    schemaVersion: 1,
    chunkSize: 128,
    start,
    chunks,
  };

  const canvas = {
    style: {},
    ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 } },
    width: 800,
    height: 600,
  };
  const sourceModelFactory = (options) =>
    createSourceModelKit({
      ...options,
      loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
    });

  return {
    canvas,
    manifest,
    rendererFactory: () => makeRenderer(extra.onRender),
    sourceModelFactory,
    visualDetails: extra.visualDetails,
  };
}

function countMeshes(root) {
  let count = 0;
  root.traverse((obj) => {
    if (obj.isMesh) count++;
  });
  return count;
}

test('Wave 6 API methods are non-enumerable and DrawCall guards hold on medium tier', async (t) => {
  const world = await createWorld(makeWorldOptions(t));
  t.after(() => world.dispose());

  // Non-enumerable API contract
  for (const key of [
    'triggerSocialEmote',
    'getSocialEmoteState',
    'createPairEmoteConsent',
    'getTransitPisSummary',
  ]) {
    assert.ok(Object.hasOwn(world, key), `world should have own property ${key}`);
    assert.equal(Object.prototype.propertyIsEnumerable.call(world, key), false, `${key} must be non-enumerable`);
    assert.equal(typeof world[key], 'function', `${key} must be a function`);
  }

  const w6 = world.debug.wave6;
  assert.ok(w6, 'world.debug.wave6 should be exposed');

  // Desktop defaults to high tier where seasonal ecology is enabled; switching to medium disables it
  assert.equal(w6.seasonalEcology.root.visible, true, 'seasonal ecology enabled on desktop default high tier');
  world.setQuality('medium');

  // Daytime non-show window (Wednesday 14:00 CST = 06:00 UTC)
  w6.setDate(new Date('2026-06-17T06:00:00Z'));
  world.update(0.05);

  // WP-26: Fireworks must be hidden (0 DrawCall) outside show window
  assert.equal(w6.fireworks.root.visible, false, 'fireworks hidden outside show window');
  assert.ok(w6.fireworks.root.parent, 'fireworks mounted under worldRoot');

  // WP-27: Seasonal ecology must be hidden on medium tier (0 DrawCall)
  assert.equal(w6.seasonalEcology.root.visible, false, 'seasonal ecology hidden on medium tier');
  assert.ok(w6.seasonalEcology.root.parent, 'seasonal ecology mounted under worldRoot');

  // WP-28: Old street vignettes must be hidden away from Pozi/Taiping streets (0 DrawCall)
  assert.equal(w6.oldStreetVignettes.root.visible, false, 'old street vignettes hidden away from old streets');
  assert.ok(w6.oldStreetVignettes.root.parent, 'old street vignettes mounted under worldRoot');

  // Verify all 6 vignette kinds are represented and marked estimated: true
  const kinds = new Set(w6.vignetteSites.map((s) => s.kind));
  for (const kind of VIGNETTE_KINDS) {
    assert.ok(kinds.has(kind), `vignetteSites should include ${kind}`);
  }
  for (const site of w6.vignetteSites) {
    assert.equal(site.estimated, true, `vignette site ${site.id} must be marked estimated: true`);
  }
});

test('WP-26 Juzizhou fireworks activates during Saturday evening show window and respects rain/reducedMotion', async (t) => {
  const world = await createWorld(makeWorldOptions(t, { quality: 'high' }));
  t.after(() => world.dispose());

  const w6 = world.debug.wave6;
  // Saturday 2026-10-03 20:30:05 CST = 2026-10-03T12:30:05Z (inside Saturday 20:30-20:50 window)
  const baseMs = Date.parse('2026-10-03T12:30:01Z');
  for (let i = 0; i < 40; i++) {
    w6.setDate(new Date(baseMs + i * 250));
    world.update(0.25);
  }
  assert.equal(w6.fireworks.root.visible, true, 'fireworks visible during active Saturday show window');
  const starMesh = w6.fireworks.root.getObjectByName('juzizhou-fireworks-stars');
  assert.ok(starMesh && starMesh.count > 0, 'fireworks should have active stars during show window');

  // Switching to rain immediately hides fireworks (0 incremental DrawCall) even with active particles
  world.setWeather('rain');
  world.update(0.05);
  assert.equal(w6.fireworks.root.visible, false, 'fireworks must immediately hide when cancelled by rain');

  // Recovering to clear weather during show window re-activates fireworks with active particles
  world.setWeather('clear');
  for (let i = 0; i < 8; i++) {
    w6.setDate(new Date(baseMs + (40 + i) * 250));
    world.update(0.25);
  }
  assert.equal(w6.fireworks.root.visible, true, 'fireworks re-activates when weather clears in show window');
  assert.ok(starMesh.count > 0, 'fireworks has active stars before exiting show window');

  // Exiting show window immediately hides fireworks (0 incremental DrawCall) even with active particles
  w6.setDate(new Date('2026-06-17T06:00:00Z'));
  world.update(0.05);
  assert.equal(w6.fireworks.root.visible, false, 'fireworks must immediately hide when leaving show window');

  // Quality & reducedMotion sync should not throw
  world.setQuality('ultra');
  w6.setReducedMotion(true);
  world.update(0.1);
  assert.equal(world.getSocialEmoteState().reducedMotion, true);
});

test('WP-27 Seasonal ecology enables on high/ultra or explicit flag and disables on low/medium', async (t) => {
  const world = await createWorld(makeWorldOptions(t));
  t.after(() => world.dispose());

  const w6 = world.debug.wave6;
  assert.equal(w6.seasonalEcology.root.visible, true, 'desktop default high tier enables seasonal ecology');

  world.setQuality('medium');
  assert.equal(w6.seasonalEcology.root.visible, false, 'seasonal ecology disables on medium tier');

  world.setQuality('high');
  assert.equal(w6.seasonalEcology.root.visible, true, 'seasonal ecology re-enables on high tier');
  w6.setDate(new Date('2026-11-10T07:00:00Z'));
  for (let i = 0; i < 10; i++) world.update(0.2);
  const state = w6.seasonalEcology.getState();
  assert.equal(state.quality, 'high');
  assert.ok(state.lastPhenology, 'seasonal ecology updated phenology');

  world.setQuality('low');
  assert.equal(w6.seasonalEcology.root.visible, false, 'seasonal ecology disables on low tier');

  // Explicit override enables even on low tier and can be toggled back to tier-driven
  w6.setSeasonalEcologyEnabled(true);
  assert.equal(w6.seasonalEcology.root.visible, true, 'explicit enable overrides low tier');
  w6.setSeasonalEcologyEnabled(false);
  assert.equal(w6.seasonalEcology.root.visible, false, 'explicit disable overrides tier');
  w6.setSeasonalEcologyEnabled(null);
  world.setQuality('ultra');
  assert.equal(w6.seasonalEcology.root.visible, true, 'clearing override restores ultra tier enablement');
});

test('WP-28 Old street vignettes activate lazily when player is inside Pozi Street during operating hours', async (t) => {
  const world = await createWorld(
    makeWorldOptions(t, {
      quality: 'high',
      start: { x: -3094, z: 724 },
      groundY: 52,
      extraSpawns: [{ x: 44, z: 120, groundY: 10 }],
    }),
  );
  t.after(() => world.dispose());

  const w6 = world.debug.wave6;
  // Set evening 20:00 when Pozi Street food stalls and charcoal BBQ are active
  world.setClockHour(20);
  for (let i = 0; i < 20; i++) world.update(0.1);
  assert.equal(w6.oldStreetVignettes.root.visible, true, 'old street vignettes visible inside Pozi Street');
  const smokeMesh = w6.oldStreetVignettes.root.getObjectByName('vignette-smoke-pool');
  assert.ok(smokeMesh && smokeMesh.count > 0, 'smoke/steam particles should spawn at Pozi Street stalls');

  // Leaving Pozi/Taiping old-street range immediately hides vignettes (0 incremental DrawCall) even with residual particles
  const moved = await world.restore({ x: 44, z: 120 });
  assert.equal(moved, true, 'player should relocate outside old-street activation radius');
  world.update(0.05);
  assert.equal(w6.oldStreetVignettes.root.visible, false, 'old street vignettes must immediately hide after leaving range');

  // Re-entering Pozi Street during operating hours reactivates vignettes cleanly
  const returned = await world.restore({ x: -3094, z: 724 });
  assert.equal(returned, true, 'player should re-enter Pozi Street');
  for (let i = 0; i < 10; i++) world.update(0.1);
  assert.equal(w6.oldStreetVignettes.root.visible, true, 'old street vignettes re-activate on re-entry');
});

test('WP-29 Social emotes overlay player joint rotations without mutating mesh tree and expose pair consent', async (t) => {
  let renderedPlayer = null;
  const world = await createWorld(
    makeWorldOptions(t, {
      quality: 'medium',
      onRender: (scene) => {
        renderedPlayer = scene.getObjectByName('block-person-player') ?? renderedPlayer;
      },
    }),
  );
  t.after(() => world.dispose());

  world.render();
  assert.ok(renderedPlayer, 'player root should be in rendered scene');
  const meshCountBefore = countMeshes(renderedPlayer);

  // Unknown emote rejected cleanly
  const bad = world.triggerSocialEmote('nonexistent-emote');
  assert.equal(bad.ok, false);
  assert.equal(world.getSocialEmoteState().active, false);

  // Trigger looping wave emote and advance
  const res = world.triggerSocialEmote('wave');
  assert.equal(res.ok, true);
  assert.equal(res.active, true);
  assert.equal(res.emoteId, 'wave');
  assert.equal(res.loop, true);

  for (let i = 0; i < 4; i++) world.update(0.05);
  const midState = world.getSocialEmoteState();
  assert.equal(midState.active, true);
  assert.equal(midState.emoteId, 'wave');
  assert.ok(midState.elapsedS >= 0.19);
  assert.ok(midState.face && typeof midState.face.eyes === 'string');

  // Mesh count strictly unchanged (only joint rotations mutated)
  assert.equal(countMeshes(renderedPlayer), meshCountBefore, 'emote must never add or remove meshes');

  // Cancel looping emote cleanly
  const cancelled = world.triggerSocialEmote(null);
  assert.equal(cancelled.ok, true);
  assert.equal(world.getSocialEmoteState().active, false);

  // Non-looping emote ('nod', durationS = 1.1) finishes cleanly after durationS
  const nodRes = world.triggerSocialEmote('nod');
  assert.equal(nodRes.ok, true);
  assert.equal(nodRes.loop, false);
  for (let i = 0; i < 25; i++) world.update(0.05);
  assert.equal(world.getSocialEmoteState().active, false, 'non-looping emote finishes after duration');

  // Pair consent state machine works via non-enumerable factory
  const consent = world.createPairEmoteConsent({ timeoutS: 10, cooldownS: 6 });
  const prop = consent.propose({ from: 'p1', to: 'p2', emoteId: 'high-five', nonce: 'n-1', now: 0 });
  assert.equal(prop.ok, true);
  assert.equal(prop.state, 'proposed');
  const acc = consent.accept({ by: 'p2', nonce: 'n-1' });
  assert.equal(acc.ok, true);
  assert.equal(acc.state, 'accepted');
});

test('WP-30 Transit PIS summary builds announcements, arrivals, board layout, and screen reader text', async (t) => {
  const world = await createWorld(makeWorldOptions(t, { quality: 'medium' }));
  t.after(() => world.dispose());

  const network = {
    lines: [
      {
        id: 'line-2',
        ref: '2',
        name: '2号线',
        nameEn: 'Line 2',
        colour: '#0099D9',
        directions: [
          {
            id: 'line-2-fwd',
            to: '光达',
            stopIds: ['stop-juzizhou', 'stop-wuyi', 'stop-guangda'],
            segmentMeters: [1510, 3690],
          },
        ],
      },
      {
        id: 'line-1',
        ref: '1',
        name: '1号线',
        nameEn: 'Line 1',
        colour: '#E60012',
        directions: [
          {
            id: 'line-1-fwd',
            to: '尚双塘',
            stopIds: ['stop-wuyi-l1'],
            segmentMeters: [],
          },
        ],
      },
    ],
    stops: [
      { id: 'stop-juzizhou', lineId: 'line-2', name: '橘子洲', nameEn: 'Orange Isle', x: -4200, z: 300 },
      { id: 'stop-wuyi', lineId: 'line-2', name: '五一广场', nameEn: 'Wuyi Square', x: -2690, z: 290 },
      { id: 'stop-wuyi-l1', lineId: 'line-1', name: '五一广场', nameEn: 'Wuyi Square', x: -2685, z: 292 },
      { id: 'stop-guangda', lineId: 'line-2', name: '光达', nameEn: 'Guangda', x: 1000, z: 300 },
    ],
  };

  const summary = world.getTransitPisSummary({
    network,
    lineId: 'line-2',
    direction: 'fwd',
    currentStopId: 'stop-juzizhou',
    phase: 'departing',
    locale: 'zh',
    style: 'lcd-platform',
    headwayS: 240,
    nowS: 60,
    count: 2,
    changshaDialect: true,
  });

  assert.equal(summary.style, 'lcd-platform');
  assert.ok(summary.announcement.zh.includes('五一广场'), 'announcement mentions next stop Wuyi Square');
  assert.ok(summary.announcement.en.includes('Wuyi Square'), 'English announcement mentions Wuyi Square');
  assert.ok(summary.announcement.dialect?.provenance === 'authored-local', 'dialect carries authored-local provenance');
  assert.equal(summary.arrivals.length, 2);
  assert.equal(summary.arrivals[0].approx, true, 'estimated headway marked approx');
  assert.ok(summary.board && summary.board.header, 'board layout generated');
  assert.ok(summary.screenReaderZh.length > 0 && summary.screenReaderEn.length > 0, 'screen reader summaries generated');
});

test('WP-30 Transit PIS live snapshot refreshes in main loop with 1s throttle, reducedMotion sync, and dispose cleanup', async (t) => {
  const world = await createWorld(makeWorldOptions(t, { quality: 'medium' }));
  let disposed = false;
  t.after(() => {
    if (!disposed) world.dispose();
  });

  const w6 = world.debug.wave6;
  assert.equal(typeof w6.getTransitPisLive, 'function', 'world.debug.wave6.getTransitPisLive must be exposed');
  assert.equal(w6.getTransitPisLive(), null, 'live PIS snapshot is null before first main-loop tick');

  // First frame populates live snapshot immediately
  world.update(0.05);
  const snap1 = w6.getTransitPisLive();
  assert.ok(snap1, 'live PIS snapshot populated after main-loop update');
  assert.ok(Array.isArray(snap1.arrivals) && snap1.arrivals.length > 0, 'live snapshot contains arrivals');
  assert.ok(snap1.board && snap1.board.header, 'live snapshot contains board layout');
  assert.ok(typeof snap1.screenReader === 'string' && snap1.screenReader.length > 0, 'live snapshot contains screenReader');
  assert.ok(Number.isFinite(snap1.updatedAtS), 'live snapshot records updatedAtS');

  // Within 1.0s throttle window, snapshot stays throttled
  world.update(0.2);
  const snapThrottled = w6.getTransitPisLive();
  assert.equal(snapThrottled.updatedAtS, snap1.updatedAtS, 'live snapshot is throttled under 1.0s');

  // Advancing >= 1.0s of clamped simulation time refreshes snapshot
  for (let i = 0; i < 22; i++) world.update(0.05);
  const snap2 = w6.getTransitPisLive();
  assert.ok(snap2.updatedAtS >= snap1.updatedAtS + 1.0, 'live snapshot refreshes after >= 1.0s');

  // reducedMotion toggle forces immediate refresh on next frame
  w6.setReducedMotion(true);
  world.update(0.05);
  const snapRm = w6.getTransitPisLive();
  assert.equal(snapRm.reducedMotion, true, 'live snapshot reflects reducedMotion update');
  assert.ok(snapRm.updatedAtS > snap2.updatedAtS, 'reducedMotion change triggers immediate live PIS refresh');

  // dispose() clears live snapshot reference
  world.dispose();
  disposed = true;
  assert.equal(w6.getTransitPisLive(), null, 'dispose() clears wave6TransitPisLive reference');
});
