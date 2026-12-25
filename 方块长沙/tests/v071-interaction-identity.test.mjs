import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { createWorld } from '../src/world.mjs';

function makeRectPolygon(cx, cz, width, depth) {
  const hw = width / 2;
  const hd = depth / 2;
  return [
    [cx - hw, cz - hd],
    [cx + hw, cz - hd],
    [cx + hw, cz + hd],
    [cx - hw, cz + hd],
    [cx - hw, cz - hd],
  ];
}

function makeTile(ix, iz, height = 10, buildings = []) {
  const size = 128;
  const originX = ix * size;
  const originZ = iz * size;
  return {
    key: `${ix}_${iz}`,
    ix,
    iz,
    terrain: { size, resolution: 17, heights: Array(289).fill(height) },
    roads: [
      {
        id: Math.abs(ix * 31 + iz * 17) + 1,
        kind: 'residential',
        width: 12,
        walkable: true,
        points: [
          [originX + 16, height, originZ + 64],
          [originX + 112, height, originZ + 64],
        ],
      },
    ],
    buildings,
  };
}

function setupMockDom(t) {
  const gradient = { addColorStop() {} };
  const drawing = new Proxy({}, { get: (object, key) => object[key] ?? (() => gradient) });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => {
    delete globalThis.document;
  });
  const canvas = {
    style: {},
    ownerDocument: {
      defaultView: {
        innerWidth: 1280,
        innerHeight: 720,
        devicePixelRatio: 1,
        navigator: { userAgent: 'Mozilla/5.0 (Windows NT 5.1)', maxTouchPoints: 0 },
        matchMedia: () => ({ matches: false }),
      },
    },
    width: 1280,
    height: 720,
  };
  const sourceModelFactory = (options) =>
    createSourceModelKit({
      ...options,
      loadModels: async () => ({ catalog: { models: [], sites: [] }, dispose() {} }),
    });
  return { canvas, sourceModelFactory };
}

function createCapturingRenderer() {
  return {
    shadowMap: {},
    xr: { enabled: false },
    info: { render: { calls: 0, triangles: 0 }, memory: { geometries: 0, textures: 0 } },
    capabilities: { getMaxAnisotropy: () => 1 },
    getContext: () => ({ getExtension: () => null, getParameter: () => 0 }),
    state: { buffers: { depth: { getReversed: () => false } } },
    renderLists: { dispose() {} },
    getRenderTarget: () => null,
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getClearColor: (color) => color.setHex(0),
    render() {},
    setRenderTarget() {},
    setPixelRatio() {},
    setSize() {},
    dispose() {},
  };
}

test('findNearbyOsmVenueCandidate does not short-circuit on lower-priority NPC or place candidates', async () => {
  const source = await readFile(new URL('../src/world.mjs', import.meta.url), 'utf8');
  const match = source.match(/function findNearbyOsmVenueCandidate\([^)]*\)\{[\s\S]*?return null;/);
  assert.ok(match, 'findNearbyOsmVenueCandidate guard must exist in world.mjs');
  const guardBlock = match[0];

  assert.doesNotMatch(
    guardBlock,
    /\bfindInteractionNpc\s*\(/,
    'lower-priority NPC (priority 40) must not short-circuit venue-enter (priority 75)',
  );
  assert.doesNotMatch(
    guardBlock,
    /\bgetPlaceInteractionCandidate\s*\(/,
    'lower-priority place-object (priority 50) must not short-circuit venue-enter (priority 75)',
  );
  for (const requiredGuard of ['venues.instance', 'riding()', 'photoMode', 'vehicleCandidate()', 'streetCandidate()']) {
    assert.ok(
      guardBlock.includes(requiredGuard),
      `higher-priority guard ${requiredGuard} must remain in findNearbyOsmVenueCandidate`,
    );
  }
});

test('runtime: outdoor OSM venue-enter remains available even when a pedestrian NPC is within interaction radius', async (t) => {
  const { canvas, sourceModelFactory } = setupMockDom(t);
  const hospitalBuilding = {
    id: 'way-273260415',
    name: '长沙口腔医院',
    amenity: 'hospital',
    height: 18,
    baseY: 10,
    polygon: makeRectPolygon(42, 54, 16, 12),
  };

  const world = await createWorld({
    canvas,
    manifest: {
      schemaVersion: 1,
      chunkSize: 128,
      start: { x: 42, z: 64 },
      chunks: { '0_0': makeTile(0, 0, 10, [hospitalBuilding]) },
    },
    rendererFactory: () => createCapturingRenderer(),
    sourceModelFactory,
    useWorker: false,
    useSlicedPipeline: false,
  });

  try {
    const initialVenue = world.getVenueInteraction();
    assert.ok(initialVenue && !initialVenue.inside, 'outdoor hospital venue-enter candidate must be present');
    assert.equal(initialVenue.venue.id, 'osm-way-273260415');

    // Step world to spawn/update nearby street NPCs; even if an NPC is in interaction range,
    // venue-enter must never be knocked out to null.
    for (let i = 0; i < 6; i++) {
      world.update(0.05, {});
      const portal = world.getVenueInteraction();
      assert.ok(portal && !portal.inside, `step ${i}: venue-enter must stay non-null`);
      assert.equal(portal.venue.portalId, initialVenue.venue.portalId);
    }

    // Higher-priority photoMode guard must still suppress outdoor venue-enter.
    world.setPhotoMode(true);
    assert.equal(world.getVenueInteraction(), null, 'photoMode must still suppress outdoor venue-enter');
    world.setPhotoMode(false);
    assert.equal(world.getVenueInteraction()?.venue?.id, 'osm-way-273260415');
  } finally {
    world.dispose();
  }
});

test('app.mjs tracks lastVenuePortalKey and triggers syncStreetPlay() on the same frame when venue portal changes', async () => {
  const source = await readFile(new URL('../src/app.mjs', import.meta.url), 'utf8');
  assert.match(source, /let streetButtonsKey='',lastStreetHud=-Infinity,lastVenuePortalKey='';/);
  assert.match(
    source,
    /const venuePortalKey=rawVenue\?`\$\{rawVenue\.inside\?'in':'out'\}:\$\{rawVenue\.venue\?\.portalId\?\?rawVenue\.venue\?\.id\?\?''\}`:'';\s*const venueChanged=venuePortalKey!==lastVenuePortalKey;\s*if\(venueChanged\)lastVenuePortalKey=venuePortalKey;\s*if\(walkStopped\|\|venueChanged\|\|now-lastStreetHud>=/,
    'venue portal transition must bypass the 100ms HUD throttle and invoke syncStreetPlay() in the same frame',
  );
  assert.match(
    source,
    /getActiveInteraction\(\)\{[^\n]*state\.interactionFrame=interactionFrame\(state\);const \{buttons\}=streetControls\(state\);/,
    'getActiveInteraction() must attach interactionFrame(state) before streetControls(state) so streetPlayState.candidates is not misread by resolvePrimary()',
  );
});

test('r17.py probe_interaction_identity attaches readonly diag snapshot without relaxing passed assertion', async () => {
  const source = await readFile(new URL('../scripts/gates/r17.py', import.meta.url), 'utf8');
  const fnMatch = source.match(/def probe_interaction_identity\(context\):[\s\S]*?(?=\ndef _is_timeout_error)/);
  assert.ok(fnMatch, 'probe_interaction_identity must exist in r17.py');
  const body = fnMatch[0];
  for (const field of ['venue:', 'npc:', 'place:', 'spot:', 'toysBlocked:']) {
    assert.ok(body.includes(field), `diag snapshot must include ${field}`);
  }
  assert.match(
    body,
    /return dict\(passed=all\(s\["active"\] and s\["targetId"\] and s\["targetId"\] == s\["opened"\]\s+and s\["action"\] == s\["active"\]\["action"\]\s+and s\["active"\]\["targetId"\] == s\["targetId"\]\s+for s in samples\), sample=samples\)/,
    'passed assertion in probe_interaction_identity must remain strictly unchanged',
  );
});
