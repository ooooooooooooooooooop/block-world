import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorld } from '../src/world.mjs';
import { createEconomyState, debitCityLife, ECONOMY_CODES } from '../src/economy-core.mjs';
import { fixture } from './helpers/city-route-world.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const busDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'transit', 'bus-changsha.json'), 'utf8'));
const metroDoc = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'transit', 'metro-changsha.json'), 'utf8'));
const appSource = fs.readFileSync(path.join(ROOT, 'src', 'app.mjs'), 'utf8');

function makeFlatManifest(height = 12) {
  const heights = Array.from({ length: 289 }, () => height);
  const chunk = { key: '0_0', ix: 0, iz: 0, terrain: { size: 128, resolution: 17, heights }, roads: [], water: [], buildings: [] };
  return { schemaVersion: 1, chunkSize: 128, start: { x: 64, z: 64 }, chunks: { '0_0': chunk } };
}

function stubTransitFetch(t) {
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const s = String(url);
    if (s.includes('bus-changsha.json')) return { ok: true, status: 200, async json() { return busDoc; } };
    if (s.includes('metro-changsha.json')) return { ok: true, status: 200, async json() { return metroDoc; } };
    return prev(url, init);
  };
  t.after(() => { globalThis.fetch = prev; });
}

function makeLedgerDebitAdapter(initialBalance, { storeAvailable = true } = {}) {
  let state = { ...createEconomyState(), balance: initialBalance };
  let opSeq = 0;
  const debits = [];
  const onDebitFare = async (payload) => {
    const amount = Math.trunc(Number(payload?.amountYuan ?? payload?.fareYuan ?? 0));
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      return { ok: false, code: 'INVALID_FARE_AMOUNT' };
    }
    if (!storeAvailable) {
      return { ok: false, code: 'STORE_UNAVAILABLE' };
    }
    const opId = `transit-test-${++opSeq}`;
    const mode = payload?.mode === 'metro' ? 'metro' : 'bus';
    const res = debitCityLife(state, {
      operationId: opId,
      kind: mode === 'metro' ? 'metro-fare' : 'bus-fare',
      quote: () => ({ ok: true, amount, label: `${mode}:${payload?.lineId ?? ''}`, meta: { settlementId: opId } }),
    });
    if (res.ok) {
      state = res.snapshot;
      debits.push({ mode, amount, balance: state.balance, opId });
      return { ok: true, amountYuan: amount, settlementId: opId, balance: state.balance };
    }
    const code = res.code === ECONOMY_CODES.INSUFFICIENT_FUNDS ? 'INSUFFICIENT_FUNDS' : 'FARE_DEBIT_REJECTED';
    return { ok: false, code };
  };
  return {
    onDebitFare,
    getBalance: () => state.balance,
    getDebits: () => debits,
  };
}

function dist3(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function makeCameraSpyRendererFactory(baseFactory) {
  let lastCam = null;
  let lastScene = null;
  return {
    rendererFactory(opts) {
      const r = baseFactory(opts);
      const origRender = r.render.bind(r);
      r.render = (scene, camera) => {
        lastScene = scene;
        lastCam = camera;
        return origRender(scene, camera);
      };
      return r;
    },
    getCameraWorld() {
      assert.ok(lastCam, 'renderer.render must have been called with a camera');
      const worldRoot = lastScene?.children?.find((c) => c?.isGroup) ?? null;
      const ox = worldRoot ? -worldRoot.position.x : 0;
      const oz = worldRoot ? -worldRoot.position.z : 0;
      return {
        x: lastCam.position.x + ox,
        y: lastCam.position.y,
        z: lastCam.position.z + oz,
      };
    },
    getScene() {
      return lastScene;
    },
  };
}

test('bus ride with balance debits 2 CNY once, follows cameraAnchor across skips, and lands safely on alight', async (t) => {
  const { options: { canvas, rendererFactory: baseRf, sourceModelFactory } } = fixture(t);
  stubTransitFetch(t);
  const ledger = makeLedgerDebitAdapter(50);
  const spy = makeCameraSpyRendererFactory(baseRf);

  const world = await createWorld({
    canvas,
    rendererFactory: spy.rendererFactory,
    sourceModelFactory,
    manifest: makeFlatManifest(12),
    welcomePreview: true,
    onDebitFare: ledger.onDebitFare,
  });
  t.after(() => world.dispose());

  const bridges = await world.ensureExpansionBridgesLoaded();
  world.update(1 / 60, {}, false, 1, true);
  world.render();
  const beforeCam = spy.getCameraWorld();

  const boardRes = await bridges.transit.boardBus({ lineId: '2' });
  assert.equal(boardRes.ok, true);
  assert.equal(bridges.transit.getActiveMode(), 'bus');
  assert.equal(ledger.getBalance(), 48, 'Bus flat fare must debit 2 CNY');

  world.update(0.25, {}, false, 2, true);
  world.render();
  const boardSnap = bridges.transit.getSnapshot();
  const boardCam = spy.getCameraWorld();
  assert.ok(boardSnap.cameraAnchor, 'Bus snapshot must expose cameraAnchor');
  assert.ok(
    dist3(boardCam, boardSnap.cameraAnchor.position) < 0.05,
    `Camera must follow bus cameraAnchor (delta=${dist3(boardCam, boardSnap.cameraAnchor.position)})`,
  );
  assert.ok(dist3(beforeCam, boardCam) > 10, 'Camera must move from origin to bus route');

  // Multiple skips must advance cameraAnchor and never double-charge
  for (let i = 0; i < 3; i += 1) {
    const skipRes = bridges.transit.skipToNextStop();
    assert.equal(skipRes.ok, true);
    world.update(0.1, {}, false, 3 + i, true);
  }
  world.render();
  const skippedSnap = bridges.transit.getSnapshot();
  const skippedCam = spy.getCameraWorld();
  assert.equal(ledger.getBalance(), 48, 'Skipping bus stops must not double-charge');
  assert.equal(ledger.getDebits().length, 1);
  assert.ok(dist3(boardCam, skippedCam) > 20, 'Camera must advance along bus route on skip');
  assert.ok(dist3(skippedCam, skippedSnap.cameraAnchor.position) < 0.05);

  const expectedStopPos = skippedSnap.pose.position;
  const alightRes = await bridges.transit.alight();
  assert.equal(alightRes.ok, true);
  assert.equal(bridges.transit.getActiveMode(), 'none');

  world.update(1 / 60, {}, false, 10, true);
  const playerAfter = world.getTravelState();
  assert.ok(Math.hypot(playerAfter.x - expectedStopPos.x, playerAfter.z - expectedStopPos.z) < 0.1, 'Player must sync to alight stop XZ');
  assert.ok(Number.isFinite(playerAfter.y) && playerAfter.y >= expectedStopPos.y - 0.1, 'Player must land safely on ground without falling through');
});

test('metro ride debits tiered fare on exit, follows cameraAnchor, and lands safely on alight', async (t) => {
  const { options: { canvas, rendererFactory: baseRf, sourceModelFactory } } = fixture(t);
  stubTransitFetch(t);
  const ledger = makeLedgerDebitAdapter(50);
  const spy = makeCameraSpyRendererFactory(baseRf);

  const world = await createWorld({
    canvas,
    rendererFactory: spy.rendererFactory,
    sourceModelFactory,
    manifest: makeFlatManifest(12),
    welcomePreview: true,
    onDebitFare: ledger.onDebitFare,
  });
  t.after(() => world.dispose());

  const bridges = await world.ensureExpansionBridgesLoaded();
  const boardRes = bridges.transit.boardMetro({
    lineId: 'line-2',
    fromStationId: 'station:五一广场',
    toStationId: 'station:光达',
    balance: ledger.getBalance(),
  });
  assert.equal(boardRes.ok, true);
  assert.equal(ledger.getBalance(), 50, 'Metro charges on exit, not entry');

  world.update(0.2, {}, false, 1, true);
  world.render();
  const cam1 = spy.getCameraWorld();
  const snap1 = bridges.transit.getSnapshot();
  assert.ok(dist3(cam1, snap1.cameraAnchor.position) < 0.05);

  const skipRes = bridges.transit.skipToNextStop();
  assert.equal(skipRes.ok, true);
  world.update(0.2, {}, false, 2, true);
  world.render();
  const cam2 = spy.getCameraWorld();
  const snap2 = bridges.transit.getSnapshot();
  assert.ok(dist3(cam1, cam2) > 50, 'Metro camera must advance to next station');
  assert.ok(dist3(cam2, snap2.cameraAnchor.position) < 0.05);

  const alightRes = await bridges.transit.alight();
  assert.equal(alightRes.ok, true);
  assert.equal(bridges.transit.getActiveMode(), 'none');
  assert.ok(ledger.getBalance() <= 48, `Metro exit must debit >= 2 CNY (got balance=${ledger.getBalance()})`);

  world.update(1 / 60, {}, false, 3, true);
  const playerAfter = world.getTravelState();
  assert.ok(Math.hypot(playerAfter.x - snap2.pose.position.x, playerAfter.z - snap2.pose.position.z) < 0.1);
  assert.ok(Number.isFinite(playerAfter.y) && playerAfter.y >= snap2.pose.position.y - 0.1);
});

test('zero balance strictly rejects bus and metro without faking debit', async (t) => {
  const { options: { canvas, rendererFactory, sourceModelFactory } } = fixture(t);
  stubTransitFetch(t);
  const ledger = makeLedgerDebitAdapter(0);

  const world = await createWorld({
    canvas,
    rendererFactory,
    sourceModelFactory,
    manifest: makeFlatManifest(12),
    welcomePreview: true,
    onDebitFare: ledger.onDebitFare,
  });
  t.after(() => world.dispose());

  const bridges = await world.ensureExpansionBridgesLoaded();

  const busRes = await bridges.transit.boardBus({ lineId: '2' });
  assert.equal(busRes.ok, false);
  assert.equal(busRes.code, 'INSUFFICIENT_FUNDS');
  assert.equal(bridges.transit.getActiveMode(), 'none');
  assert.equal(ledger.getBalance(), 0);

  const metroRes = bridges.transit.boardMetro({
    lineId: 'line-2',
    fromStationId: 'station:五一广场',
    toStationId: 'station:光达',
    balance: ledger.getBalance(),
  });
  assert.equal(metroRes.ok, false);
  assert.equal(metroRes.code, 'INSUFFICIENT_FUNDS');
  assert.equal(bridges.transit.getActiveMode(), 'none');
  assert.equal(ledger.getBalance(), 0);
});

test('store === null (offline ledger unavailable) rejects transit debit honestly without crashing', async (t) => {
  const { options: { canvas, rendererFactory, sourceModelFactory } } = fixture(t);
  stubTransitFetch(t);
  const ledger = makeLedgerDebitAdapter(50, { storeAvailable: false });

  const world = await createWorld({
    canvas,
    rendererFactory,
    sourceModelFactory,
    manifest: makeFlatManifest(12),
    welcomePreview: true,
    onDebitFare: ledger.onDebitFare,
  });
  t.after(() => world.dispose());

  const bridges = await world.ensureExpansionBridgesLoaded();

  const busRes = await bridges.transit.boardBus({ lineId: '2' });
  assert.equal(busRes.ok, false);
  assert.equal(busRes.code, 'STORE_UNAVAILABLE');
  assert.equal(bridges.transit.getActiveMode(), 'none');

  // Metro boarded without pre-check still rejects honestly at exit debit
  const metroBoard = bridges.transit.boardMetro({
    lineId: 'line-2',
    fromStationId: 'station:五一广场',
    toStationId: 'station:光达',
  });
  assert.equal(metroBoard.ok, true);
  bridges.transit.skipToNextStop();
  const metroAlight = await bridges.transit.alight();
  assert.equal(metroAlight.ok, false);
  assert.equal(metroAlight.code, 'STORE_UNAVAILABLE');
  assert.equal(bridges.transit.getActiveMode(), 'none');
});

test('10 consecutive board/skip/alight cycles stay free of camera lockups and ground fall-through', async (t) => {
  const { options: { canvas, rendererFactory: baseRf, sourceModelFactory } } = fixture(t);
  stubTransitFetch(t);
  const ledger = makeLedgerDebitAdapter(100);
  const spy = makeCameraSpyRendererFactory(baseRf);

  const world = await createWorld({
    canvas,
    rendererFactory: spy.rendererFactory,
    sourceModelFactory,
    manifest: makeFlatManifest(12),
    welcomePreview: true,
    onDebitFare: ledger.onDebitFare,
  });
  t.after(() => world.dispose());

  const bridges = await world.ensureExpansionBridgesLoaded();
  let frame = 1;
  for (let round = 0; round < 10; round += 1) {
    if (round % 2 === 0) {
      const b = await bridges.transit.boardBus({ lineId: '2' });
      assert.equal(b.ok, true, `Round ${round} bus board failed`);
    } else {
      const m = bridges.transit.boardMetro({
        lineId: 'line-2',
        fromStationId: 'station:五一广场',
        toStationId: 'station:光达',
        balance: ledger.getBalance(),
      });
      assert.equal(m.ok, true, `Round ${round} metro board failed`);
    }
    world.update(0.1, {}, false, frame++, true);
    const skip = await bridges.transit.skipToNextStop();
    assert.equal(skip.ok, true, `Round ${round} skip failed`);
    world.update(0.1, {}, false, frame++, true);
    const snapBeforeAlight = bridges.transit.getSnapshot();
    const alight = await bridges.transit.alight();
    assert.equal(alight.ok, true, `Round ${round} alight failed`);
    world.update(1 / 60, {}, false, frame++, true);
    world.render();

    assert.equal(bridges.transit.getActiveMode(), 'none');
    const cam = spy.getCameraWorld();
    assert.ok(Number.isFinite(cam.x) && Number.isFinite(cam.y) && Number.isFinite(cam.z), `Round ${round} camera NaN`);
    const p = world.getTravelState();
    const expectedY = snapBeforeAlight?.pose?.position?.y ?? 0;
    assert.ok(Number.isFinite(p.y) && p.y >= expectedY - 0.1, `Round ${round} player fell below ground`);
  }
  assert.equal(ledger.getDebits().length, 10, 'All 10 rides must settle once each');
  assert.ok(ledger.getBalance() <= 80, 'All 10 rides must deduct real fares');
});

test('remote unhydrated chunk alight never drops to y=0, snaps to real groundY on hydration, and restores player visibility', async (t) => {
  const { options: { canvas, rendererFactory: baseRf, sourceModelFactory } } = fixture(t);
  const ledger = makeLedgerDebitAdapter(50);
  const spy = makeCameraSpyRendererFactory(baseRf);

  const chunkSize = 128;
  const remoteGroundY = 54.5;
  let targetKey = null;
  let targetIx = 0;
  let targetIz = 0;
  let releaseRemoteChunk;
  const remoteChunkGate = new Promise((resolve) => {
    releaseRemoteChunk = resolve;
  });
  let remoteChunkFetched = false;

  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const s = String(url);
    if (s.includes('bus-changsha.json')) return { ok: true, status: 200, async json() { return busDoc; } };
    if (s.includes('metro-changsha.json')) return { ok: true, status: 200, async json() { return metroDoc; } };
    if (targetKey && s.includes(`remote-chunk-${targetKey}.json`)) {
      remoteChunkFetched = true;
      await remoteChunkGate;
      return {
        ok: true,
        status: 200,
        async json() {
          return {
            key: targetKey,
            ix: targetIx,
            iz: targetIz,
            terrain: { size: chunkSize, resolution: 17, heights: Array.from({ length: 289 }, () => remoteGroundY) },
            roads: [],
            water: [],
            buildings: [],
          };
        },
      };
    }
    return prevFetch(url, init);
  };
  t.after(() => { globalThis.fetch = prevFetch; });

  const manifest = makeFlatManifest(42);
  manifest.origin = { y: 42 };

  const world = await createWorld({
    canvas,
    rendererFactory: spy.rendererFactory,
    sourceModelFactory,
    manifest,
    welcomePreview: false,
    onDebitFare: ledger.onDebitFare,
  });
  t.after(() => world.dispose());

  const bridges = await world.ensureExpansionBridgesLoaded();
  world.update(1 / 60, {}, false, 1, true);
  world.render();

  // Locate playerMade.root in worldRoot (positioned at spawn (64, 42, 64)).
  const scene = spy.getScene();
  const worldRoot = scene?.children?.find((c) => c?.isGroup) ?? null;
  const spawnState = world.getTravelState();
  const playerRoot = worldRoot?.children?.find(
    (c) => c?.isGroup && Math.hypot(c.position.x - spawnState.x, c.position.z - spawnState.z) < 0.01 && Math.abs(c.position.y - spawnState.y) < 0.01,
  ) ?? null;
  assert.ok(playerRoot, 'Must locate playerMade.root inside worldRoot');
  assert.equal(playerRoot.visible, true, 'Player avatar must be visible before boarding');

  const boardRes = await bridges.transit.boardBus({ lineId: '2', stopIndex: 0 });
  assert.equal(boardRes.ok, true);
  world.update(0.1, {}, false, 2, true);
  assert.equal(playerRoot.visible, false, 'Player avatar must be hidden while riding bus');

  const skipRes = bridges.transit.skipToNextStop();
  assert.equal(skipRes.ok, true);
  world.update(0.1, {}, false, 3, true);

  // Register the exact destination chunk as a remote unhydrated URL before alighting.
  const preAlightPos = bridges.transit.getSnapshot().pose.position;
  targetIx = Math.floor(preAlightPos.x / chunkSize);
  targetIz = Math.floor(preAlightPos.z / chunkSize);
  targetKey = `${targetIx}_${targetIz}`;
  assert.notEqual(targetKey, '0_0', 'Target bus stop must lie in a remote chunk');
  manifest.chunks[targetKey] = `./data/chunks/remote-chunk-${targetKey}.json`;

  // Alight while remote chunk is still unhydrated (fxGroundAt returns NaN).
  const alightRes = await bridges.transit.alight();
  assert.equal(alightRes.ok, true);
  world.update(1 / 60, {}, false, 4, true);
  await new Promise((r) => setTimeout(r, 15));

  const interimState = world.getState();
  assert.ok(interimState.y > 10, `Unhydrated remote alight must NOT drop to y=0 (got y=${interimState.y})`);
  assert.equal(interimState.groundHit, false, 'groundSampledHit must honestly stay false before chunk hydrates');
  assert.equal(playerRoot.visible, true, 'Player avatar visibility must be restored immediately upon alight');
  assert.equal(remoteChunkFetched, true, 'Alighting into an unhydrated chunk must actively request chunk hydration');

  // Now hydrate the remote chunk and advance frames; pendingTransitGroundSnap must snap to real groundY.
  releaseRemoteChunk();
  for (let i = 0; i < 12; i += 1) {
    await new Promise((r) => setTimeout(r, 10));
    world.update(1 / 60, {}, false, 5 + i, true);
    if (world.getState().groundHit) break;
  }

  const snappedState = world.getState();
  assert.equal(snappedState.groundHit, true, 'Player must snap to real terrain once remote chunk hydrates');
  assert.ok(
    Math.abs(snappedState.y - remoteGroundY) < 0.05,
    `Player y must snap to real remote groundY=${remoteGroundY} (got y=${snappedState.y})`,
  );
  assert.ok(
    Math.abs(snappedState.groundY - remoteGroundY) < 0.05,
    `Player groundY must match real remote groundY=${remoteGroundY} (got groundY=${snappedState.groundY})`,
  );
  assert.equal(playerRoot.visible, true, 'Player avatar must remain visible after terrain snap');
});

test('app.mjs wiring contract: passes onDebitFare to createWorld and awaits boardBus', () => {
  assert.match(appSource, /createWorld\(\{[\s\S]{0,1200}onDebitFare\s*:\s*async\s+payload/);
  assert.match(appSource, /INSUFFICIENT_FUNDS/);
  assert.match(appSource, /STORE_UNAVAILABLE/);
  assert.match(appSource, /onBoardBus\s*:\s*async\s*\(\)\s*=>\s*\{[\s\S]{0,120}await\s+transit\?\.boardBus/);
});
