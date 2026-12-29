import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorld } from '../src/world.mjs';
import { fixture } from './helpers/city-route-world.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const busDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'transit', 'bus-changsha.json'), 'utf8'));
const metroDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'transit', 'metro-changsha.json'), 'utf8'));

function makeMinimalManifest() {
  const heights = Array.from({ length: 289 }, () => 10);
  const chunk = { key: '0_0', ix: 0, iz: 0, terrain: { size: 128, resolution: 17, heights }, roads: [], water: [], buildings: [] };
  return { schemaVersion: 1, chunkSize: 128, start: { x: 64, z: 64 }, chunks: { '0_0': chunk } };
}

function isTransitUrl(url) {
  const s = String(url);
  return s.includes('bus-changsha.json') || s.includes('metro-changsha.json');
}

function stubTransitFetch(t, handler) {
  const prev = globalThis.fetch;
  globalThis.fetch = (url, init) => {
    if (isTransitUrl(url)) return handler(String(url), init);
    return prev(url, init);
  };
  t.after(() => {
    globalThis.fetch = prev;
  });
}

function captureWarns(t) {
  const warns = [];
  const prev = console.warn;
  console.warn = (...args) => {
    warns.push(args.map((a) => String(a)).join(' '));
  };
  t.after(() => {
    console.warn = prev;
  });
  return warns;
}

function jsonResponse(doc, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return doc;
    },
  };
}

test('welcomePreview stays lazy and never pre-fetches transit network JSONs', async (t) => {
  const { options: { canvas, rendererFactory, sourceModelFactory } } = fixture(t);
  const requestedUrls = [];
  stubTransitFetch(t, async (url) => {
    requestedUrls.push(url);
    if (url.includes('bus-changsha.json')) return jsonResponse(busDoc);
    if (url.includes('metro-changsha.json')) return jsonResponse(metroDoc);
    return { ok: false, status: 404, async json() { return {}; } };
  });

  const world = await createWorld({
    canvas,
    rendererFactory,
    sourceModelFactory,
    manifest: makeMinimalManifest(),
    welcomePreview: true,
  });
  t.after(() => world.dispose());

  for (let i = 1; i <= 5; i += 1) {
    world.update(1 / 60, {}, false, i, false);
  }
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(requestedUrls.length, 0, 'Welcome screen must not fetch 1.46MB transit JSONs');
  assert.equal(world.getExpansionBridges(), null);
});

test('ensureExpansionBridgesLoaded wires real bus & metro networks and full 3D ride lifecycles', async (t) => {
  const { options: { canvas, rendererFactory, sourceModelFactory } } = fixture(t);
  const requestedUrls = [];
  stubTransitFetch(t, async (url) => {
    requestedUrls.push(url);
    if (url.includes('bus-changsha.json')) return jsonResponse(busDoc);
    if (url.includes('metro-changsha.json')) return jsonResponse(metroDoc);
    return { ok: false, status: 404, async json() { return {}; } };
  });

  const debits = [];
  const world = await createWorld({
    canvas,
    rendererFactory,
    sourceModelFactory,
    manifest: makeMinimalManifest(),
    welcomePreview: true,
    onDebitFare(payload) {
      debits.push(payload);
      return { ok: true };
    },
  });
  t.after(() => world.dispose());

  const bridges = await world.ensureExpansionBridgesLoaded();
  assert.ok(bridges, 'Expansion bridges should resolve');
  assert.ok(bridges.transit && bridges.homeLiving && bridges.intercity && bridges.precincts);
  assert.ok(requestedUrls.some((u) => u.includes('bus-changsha.json')));
  assert.ok(requestedUrls.some((u) => u.includes('metro-changsha.json')));

  // Bus ride: board -> skip -> alight
  const busBoard = bridges.transit.boardBus({ lineId: '2' });
  assert.equal(busBoard.ok, true);
  assert.equal(busBoard.mode, 'bus');
  assert.equal(bridges.transit.getActiveMode(), 'bus');
  assert.ok(busBoard.snapshot.pis?.zh?.length > 0 && busBoard.snapshot.pis?.en?.length > 0);
  assert.ok(Array.isArray(busBoard.snapshot.pis?.routeStrip) && busBoard.snapshot.pis.routeStrip.length >= 2);
  assert.equal(debits.length, 1);
  assert.equal(debits[0].mode, 'bus');
  assert.equal(debits[0].amountYuan, 2);

  const busSkip = bridges.transit.skipToNextStop();
  assert.equal(busSkip.ok, true);
  assert.equal(busSkip.snapshot.currentStopIndex, 1);
  assert.equal(debits.length, 1, 'Skipping bus stops must not double-charge');

  const busAlight = bridges.transit.alight();
  assert.equal(busAlight.ok, true);
  assert.equal(bridges.transit.getActiveMode(), 'none');

  // Metro ride: board -> skip -> alight
  const metroBoard = bridges.transit.boardMetro({
    lineId: 'line-2',
    fromStationId: 'station:五一广场',
    toStationId: 'station:光达',
  });
  assert.equal(metroBoard.ok, true);
  assert.equal(metroBoard.mode, 'metro');
  assert.equal(bridges.transit.getActiveMode(), 'metro');
  assert.equal(metroBoard.snapshot.currentStopName, '五一广场');
  assert.ok(metroBoard.snapshot.pis?.zh?.length > 0 && metroBoard.snapshot.pis?.en?.length > 0);
  assert.ok(Array.isArray(metroBoard.snapshot.pis?.routeStrip) && metroBoard.snapshot.pis.routeStrip.length >= 2);
  assert.equal(debits.length, 1, 'Metro charges on exit, not entry');

  const metroSkip = bridges.transit.skipToNextStop();
  assert.equal(metroSkip.ok, true);
  assert.ok(metroSkip.snapshot.currentStopIndex >= 1);

  const metroAlight = bridges.transit.alight();
  assert.equal(metroAlight.ok, true);
  assert.equal(bridges.transit.getActiveMode(), 'none');
  assert.equal(debits.length, 2);
  assert.equal(debits[1].mode, 'metro');
  assert.ok(debits[1].amountYuan >= 2);
});

test('onDebitFare rejection blocks bus boarding honestly without faking payment', async (t) => {
  const { options: { canvas, rendererFactory, sourceModelFactory } } = fixture(t);
  stubTransitFetch(t, async (url) => {
    if (url.includes('bus-changsha.json')) return jsonResponse(busDoc);
    if (url.includes('metro-changsha.json')) return jsonResponse(metroDoc);
    return { ok: false, status: 404, async json() { return {}; } };
  });

  const world = await createWorld({
    canvas,
    rendererFactory,
    sourceModelFactory,
    manifest: makeMinimalManifest(),
    welcomePreview: true,
    onDebitFare() {
      return { ok: false, code: 'INSUFFICIENT_FUNDS' };
    },
  });
  t.after(() => world.dispose());

  const bridges = await world.ensureExpansionBridgesLoaded();
  const res = bridges.transit.boardBus({ lineId: '2' });
  assert.equal(res.ok, false);
  assert.equal(bridges.transit.getActiveMode(), 'none');
});

test('partial failure: missing bus JSON degrades only bus while metro and other bridges keep working', async (t) => {
  const { options: { canvas, rendererFactory, sourceModelFactory } } = fixture(t);
  const warns = captureWarns(t);
  stubTransitFetch(t, async (url) => {
    if (url.includes('bus-changsha.json')) return { ok: false, status: 404, async json() { return {}; } };
    if (url.includes('metro-changsha.json')) return jsonResponse(metroDoc);
    return { ok: false, status: 404, async json() { return {}; } };
  });

  const world = await createWorld({
    canvas,
    rendererFactory,
    sourceModelFactory,
    manifest: makeMinimalManifest(),
    welcomePreview: true,
  });
  t.after(() => world.dispose());

  const bridges = await world.ensureExpansionBridgesLoaded();
  assert.ok(bridges.transit && bridges.homeLiving && bridges.intercity && bridges.precincts);

  const busRes = bridges.transit.boardBus({ lineId: '2' });
  assert.equal(busRes.ok, false);
  assert.equal(busRes.code, 'BUS_NETWORK_UNAVAILABLE');

  const metroRes = bridges.transit.boardMetro({
    lineId: 'line-2',
    fromStationId: 'station:五一广场',
    toStationId: 'station:光达',
  });
  assert.equal(metroRes.ok, true);
  assert.equal(metroRes.mode, 'metro');
  bridges.transit.alight();

  assert.equal(warns.filter((w) => w.includes('[transit] bus')).length, 1);
  assert.equal(warns.filter((w) => w.includes('[transit] metro')).length, 0);
});

test('corrupt JSON and HTTP 500 degrade safely without breaking other expansion bridges', async (t) => {
  const { options: { canvas, rendererFactory, sourceModelFactory } } = fixture(t);
  const warns = captureWarns(t);
  stubTransitFetch(t, async (url) => {
    if (url.includes('bus-changsha.json')) {
      return {
        ok: true,
        status: 200,
        async json() {
          throw new SyntaxError('Unexpected token in bus JSON');
        },
      };
    }
    if (url.includes('metro-changsha.json')) {
      return { ok: false, status: 500, async json() { return {}; } };
    }
    return { ok: false, status: 404, async json() { return {}; } };
  });

  const world = await createWorld({
    canvas,
    rendererFactory,
    sourceModelFactory,
    manifest: makeMinimalManifest(),
    welcomePreview: true,
  });
  t.after(() => world.dispose());

  const bridges = await world.ensureExpansionBridgesLoaded();
  assert.ok(bridges.transit && bridges.homeLiving && bridges.intercity && bridges.precincts);
  assert.equal(bridges.transit.boardBus({ lineId: '2' }).code, 'BUS_NETWORK_UNAVAILABLE');
  assert.equal(bridges.transit.boardMetro({ lineId: 'line-2', fromStationId: 'station:五一广场', toStationId: 'station:光达' }).code, 'METRO_NETWORK_UNAVAILABLE');
  assert.equal(warns.filter((w) => w.includes('[transit] bus')).length, 1);
  assert.equal(warns.filter((w) => w.includes('[transit] metro')).length, 1);
});

test('missing globalThis.fetch degrades cleanly to null networks without throwing', async (t) => {
  const { options: { canvas, rendererFactory, sourceModelFactory } } = fixture(t);
  const world = await createWorld({
    canvas,
    rendererFactory,
    sourceModelFactory,
    manifest: makeMinimalManifest(),
    welcomePreview: true,
  });
  t.after(() => world.dispose());

  const prevFetch = globalThis.fetch;
  globalThis.fetch = undefined;
  t.after(() => {
    globalThis.fetch = prevFetch;
  });

  const bridges = await world.ensureExpansionBridgesLoaded();
  assert.ok(bridges.transit && bridges.homeLiving && bridges.intercity && bridges.precincts);
  assert.equal(bridges.transit.boardBus({ lineId: '2' }).code, 'BUS_NETWORK_UNAVAILABLE');
  assert.equal(bridges.transit.boardMetro({ lineId: 'line-2', fromStationId: 'station:五一广场', toStationId: 'station:光达' }).code, 'METRO_NETWORK_UNAVAILABLE');
});

test('disposing world while transit network fetches are in flight returns null and prevents leaks', async (t) => {
  const { options: { canvas, rendererFactory, sourceModelFactory } } = fixture(t);
  const resolvers = [];
  stubTransitFetch(t, (url) => new Promise((resolve) => {
    resolvers.push({ url, resolve });
  }));

  const world = await createWorld({
    canvas,
    rendererFactory,
    sourceModelFactory,
    manifest: makeMinimalManifest(),
    welcomePreview: true,
  });

  const pending = world.ensureExpansionBridgesLoaded();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(resolvers.length, 2, 'Expected both bus and metro fetches to be in flight');
  world.dispose();

  for (const entry of resolvers) {
    if (entry.url.includes('bus-changsha.json')) entry.resolve(jsonResponse(busDoc));
    else if (entry.url.includes('metro-changsha.json')) entry.resolve(jsonResponse(metroDoc));
    else entry.resolve({ ok: false, status: 404, async json() { return {}; } });
  }

  const resolved = await pending;
  assert.equal(resolved, null);
  assert.equal(world.getExpansionBridges(), null);
});
