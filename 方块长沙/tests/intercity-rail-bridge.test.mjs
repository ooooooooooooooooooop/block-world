import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { createIntercityRailBridge, quoteMaglevFare } from '../src/intercity-rail-bridge.mjs';
import { loadRailNetwork } from '../src/rail-network.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const AIR_MAGLEV_PATH = path.join(ROOT, 'data', 'transit', 'air-maglev-changsha.json');
const RAIL_DATA_PATH = path.join(ROOT, 'data', 'transit', 'rail-changsha.json');
const BRIDGE_SRC_PATH = path.join(ROOT, 'src', 'intercity-rail-bridge.mjs');

const transitData = JSON.parse(fs.readFileSync(AIR_MAGLEV_PATH, 'utf8'));
const railJson = JSON.parse(fs.readFileSync(RAIL_DATA_PATH, 'utf8'));
const railNetwork = loadRailNetwork(railJson);

const VERIFIED_INTERCITY_FARES = {
  verified: true,
  pairs: {
    '长沙->树木岭': 5,
    '长沙->洞井': 7,
    '长沙->暮云': 11,
  },
};

function countPointLights(object3D) {
  let count = 0;
  object3D.traverse((node) => {
    if (node?.isPointLight || node instanceof THREE.PointLight) {
      count += 1;
    }
  });
  return count;
}

test('maglev full flow: 10/20 CNY fares, 140 km/h stepping, east portal turnaround, and alight', async () => {
  const parent = new THREE.Scene();
  let balance = 50;
  const debits = [];
  let fakeTime = 1_700_000_000_000;

  const bridge = createIntercityRailBridge({
    parent,
    transitData,
    railNetwork,
    portalTransitionSeconds: 1.0,
    now: () => (fakeTime += 1000),
    onDebitFare: async (payload) => {
      debits.push(payload);
      if (balance < payload.fareYuan) {
        return { ok: false, code: 'INSUFFICIENT_FUNDS' };
      }
      balance -= payload.fareYuan;
      return { ok: true, balance };
    },
  });

  // 1:1 Changsha Maglev Express real fares (10 / 20 CNY)
  assert.equal(quoteMaglevFare('maglev-south', 'maglev-airport'), 20);
  assert.equal(quoteMaglevFare('maglev-south', 'maglev-langli'), 10);
  assert.equal(quoteMaglevFare('maglev-langli', 'maglev-airport'), 10);

  // Insufficient balance rejected before debit
  const rejected = await bridge.startMaglevTrip({
    from: 'maglev-south',
    to: 'maglev-airport',
    balance: 10,
  });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.code, 'INSUFFICIENT_FUNDS');
  assert.equal(debits.length, 0);

  // Outbound Changsha South -> Huanghua Airport (20 CNY, 140 km/h default speed)
  const outRes = await bridge.startMaglevTrip({
    from: 'maglev-south',
    to: 'maglev-airport',
    balance,
  });
  assert.equal(outRes.ok, true);
  assert.equal(outRes.fareYuan, 20);
  assert.equal(outRes.ride.status, 'riding');
  assert.equal(outRes.ride.direction, 'outbound');
  assert.equal(balance, 30);
  assert.equal(debits.length, 1);
  assert.equal(debits[0].mode, 'maglev');

  // Cannot start rail trip while maglev is active
  const conflictRail = await bridge.startRailTrip({
    fromStationId: '长沙',
    toStationId: '树木岭',
    fareTable: VERIFIED_INTERCITY_FARES,
  });
  assert.equal(conflictRail.ok, false);
  assert.equal(conflictRail.code, 'another-trip-active');
  assert.equal(conflictRail.activeMode, 'maglev');

  // Cannot alight mid-ride
  const midAlight = bridge.alight();
  assert.equal(midAlight.ok, false);
  assert.equal(midAlight.code, 'MAGLEV_NOT_ARRIVED');

  // Step along track at 140 km/h (~38.89 m/s) across ~5461m in-bounds track (~141s)
  const startX = bridge.getSnapshot().activePose.x;
  bridge.step(10, { clockHour: 10, weather: 'clear' });
  const midX = bridge.getSnapshot().activePose.x;
  assert.ok(midX > startX, `expected eastbound x to increase (${startX} -> ${midX})`);

  for (let i = 0; i < 140 && bridge.getSnapshot().maglev.status === 'riding'; i++) {
    bridge.step(1.0, { clockHour: 10, weather: 'clear' });
  }
  assert.equal(bridge.getSnapshot().maglev.status, 'portalTransition');

  // Complete portal transition into arrivedPortal
  bridge.step(1.1, { clockHour: 10, weather: 'clear' });
  assert.equal(bridge.getSnapshot().maglev.status, 'arrivedPortal');

  // Initiate separately billed return trip from east airport portal (20 CNY)
  const retRes = await bridge.startMaglevTrip({
    from: 'maglev-airport',
    to: 'maglev-south',
    balance,
  });
  assert.equal(retRes.ok, true);
  assert.equal(retRes.fareYuan, 20);
  assert.equal(retRes.ride.direction, 'inbound');
  assert.equal(retRes.ride.status, 'riding');
  assert.equal(balance, 10);
  assert.equal(debits.length, 2);
  assert.equal(bridge.getSnapshot().stats.totalMaglevPaidYuan, 40);

  // Step inbound back to Changsha South -> arrived
  for (let i = 0; i < 160 && bridge.getSnapshot().maglev.status === 'riding'; i++) {
    bridge.step(1.0, { clockHour: 10.5, weather: 'clear' });
  }
  assert.equal(bridge.getSnapshot().maglev.status, 'arrived');

  // Alight cleanly returns to idle
  const doneRes = bridge.alight();
  assert.equal(doneRes.ok, true);
  assert.equal(doneRes.mode, 'maglev');
  assert.equal(bridge.getSnapshot().activeMode, null);
  assert.equal(bridge.getSnapshot().maglev.status, 'idle');

  bridge.dispose();
});

test('intercity rail flow: unverified fare guard, idempotent debit, early alight & terminal alight', async () => {
  let debitCalls = 0;
  let totalDebited = 0;

  const bridge = createIntercityRailBridge({
    railNetwork: railJson, // verifies auto-loading raw changsha-transit/v1 JSON
    railOptions: { boardingDurationSec: 2, dwellDurationSec: 5 },
    onDebitFare: async (payload) => {
      debitCalls += 1;
      totalDebited += payload.fareYuan;
      return { ok: true };
    },
  });

  // Unverified fares must be rejected with 0 debit
  const unverified = await bridge.startRailTrip({
    fromStationId: '长沙',
    toStationId: '树木岭',
  });
  assert.equal(unverified.ok, false);
  assert.equal(unverified.code, 'fare-unverified');
  assert.equal(debitCalls, 0);

  // Out-of-bounds HSR destination must remain non-sellable
  const oob = await bridge.startRailTrip({
    fromStationId: '长沙南',
    toStationId: '广州南',
    fareTable: VERIFIED_INTERCITY_FARES,
  });
  assert.equal(oob.ok, false);
  assert.equal(oob.code, 'out-of-bounds-not-sellable');
  assert.equal(debitCalls, 0);

  // Purchase & board intercity trip 长沙 -> 洞井 (7 CNY) with autoBoard=false first to verify idempotent replay
  const firstTicket = await bridge.startRailTrip({
    fromStationId: '长沙',
    toStationId: '洞井',
    operationId: 'op-bridge-rail-01',
    fareTable: VERIFIED_INTERCITY_FARES,
    autoBoard: false,
  });
  assert.equal(firstTicket.ok, true);
  assert.equal(firstTicket.state, 'ticketed');
  assert.equal(firstTicket.receipt.fareYuan, 7);
  assert.equal(debitCalls, 1);
  assert.equal(totalDebited, 7);

  // Idempotent replay with same operationId does NOT debit again
  const replay = await bridge.startRailTrip({
    fromStationId: '长沙',
    toStationId: '洞井',
    operationId: 'op-bridge-rail-01',
    fareTable: VERIFIED_INTERCITY_FARES,
    autoBoard: true,
  });
  assert.equal(replay.ok, true);
  assert.equal(replay.idempotent, true);
  assert.equal(replay.state, 'riding');
  assert.equal(debitCalls, 1);
  assert.equal(totalDebited, 7);

  // Alight while moving must be blocked
  const movingAlight = bridge.alight();
  assert.equal(movingAlight.ok, false);
  assert.equal(movingAlight.code, 'train-in-motion');

  // Step until intermediate station 树木岭 (dwelling)
  for (let i = 0; i < 40 && bridge.getSnapshot().rail.state === 'riding'; i++) {
    bridge.step(10, { clockHour: 14, weather: 'clear' });
  }
  assert.equal(bridge.getSnapshot().rail.state, 'dwelling');
  assert.equal(bridge.getSnapshot().rail.currentStop.name, '树木岭');

  // Early alight at intermediate station
  const earlyRes = bridge.alight();
  assert.equal(earlyRes.ok, true);
  assert.equal(earlyRes.mode, 'rail');
  assert.equal(earlyRes.earlyAlight, true);
  assert.equal(earlyRes.alightedStop.name, '树木岭');
  assert.equal(bridge.getSnapshot().activeMode, null);
  assert.equal(bridge.getSnapshot().rail.state, 'idle');

  // Second trip: ride to terminal destination 长沙 -> 树木岭 (5 CNY)
  const trip2 = await bridge.startRailTrip({
    fromStationId: '长沙',
    toStationId: '树木岭',
    operationId: 'op-bridge-rail-02',
    fareTable: VERIFIED_INTERCITY_FARES,
  });
  assert.equal(trip2.ok, true);
  assert.equal(trip2.state, 'riding');
  assert.equal(debitCalls, 2);
  assert.equal(totalDebited, 12);

  for (let i = 0; i < 40 && bridge.getSnapshot().rail.state === 'riding'; i++) {
    bridge.update(10, { clockHour: 15, weather: 'clear' });
  }
  assert.equal(bridge.getSnapshot().rail.state, 'alighting');

  const terminalAlight = bridge.alight();
  assert.equal(terminalAlight.ok, true);
  assert.equal(terminalAlight.earlyAlight, false);
  assert.equal(terminalAlight.alightedStop.name, '树木岭');
  assert.equal(bridge.getSnapshot().activeMode, null);

  bridge.dispose();
});

test('airport east portal FIDS, day/night emissive intensity, dispose cleanup, and 0 PointLight / 0 rAF', async () => {
  const parent = new THREE.Group();
  const bridge = createIntercityRailBridge({
    parent,
    transitData,
    railNetwork,
  });

  // Mounted in parent with CSX/ZGHA metadata and non-sellable flight slot
  assert.equal(bridge.group.parent, parent);
  assert.equal(bridge.portal.root.parent, bridge.group);
  const initSnap = bridge.getSnapshot();
  assert.equal(initSnap.portal.airportIata, 'CSX');
  assert.equal(initSnap.portal.airportIcao, 'ZGHA');
  assert.deepEqual(initSnap.portal.flightProducts, []);
  assert.equal(initSnap.portal.canPurchaseFlight, false);
  assert.ok(initSnap.portal.flightBoard.length > 0);

  // Locate portal emissive strip & FIDS screen meshes
  const stripMesh = bridge.portal.root.getObjectByName('portal-strip-top');
  const fidsMesh = bridge.portal.root.getObjectByName('fids-screen');
  assert.ok(stripMesh?.material && fidsMesh?.material);

  // Daytime clear weather
  const daySnap = bridge.step(0.5, { clockHour: 12, weather: 'clear' });
  assert.equal(daySnap.isNight, false);
  const dayStripEmissive = stripMesh.material.emissiveIntensity;
  const dayFidsEmissive = fidsMesh.material.emissiveIntensity;

  // Nighttime storm weather: higher emissive glow & weather delay on FIDS
  const nightSnap = bridge.step(0.5, { clockHour: 21.5, weather: 'storm' });
  assert.equal(nightSnap.isNight, true);
  assert.ok(
    stripMesh.material.emissiveIntensity > dayStripEmissive,
    `expected night portal glow (${stripMesh.material.emissiveIntensity}) > day (${dayStripEmissive})`,
  );
  assert.ok(
    fidsMesh.material.emissiveIntensity > dayFidsEmissive,
    `expected night FIDS glow (${fidsMesh.material.emissiveIntensity}) > day (${dayFidsEmissive})`,
  );
  assert.ok(nightSnap.portal.flightBoard.every(f => f.status === '天气延误'));

  // Runtime scene graph constraint: 0 PointLight
  assert.equal(countPointLights(bridge.group), 0);

  // Source static constraint: 0 PointLight and 0 requestAnimationFrame
  const src = fs.readFileSync(BRIDGE_SRC_PATH, 'utf8');
  assert.equal(/\bPointLight\b/.test(src), false, 'intercity-rail-bridge.mjs must not instantiate PointLight');
  assert.equal(/\brequestAnimationFrame\b/.test(src), false, 'intercity-rail-bridge.mjs must not call requestAnimationFrame');

  // Idempotent dispose() detaches group and cleans up child subsystems
  const d1 = bridge.dispose();
  const d2 = bridge.dispose();
  assert.equal(d1.ok, true);
  assert.equal(d1.alreadyDisposed, false);
  assert.equal(d2.ok, true);
  assert.equal(d2.alreadyDisposed, true);
  assert.equal(bridge.isDisposed(), true);
  assert.equal(bridge.group.parent, null);
  assert.equal(bridge.portal.isDisposed(), true);
  assert.equal(bridge.maglevSession.isDisposed(), true);
  assert.equal(bridge.railSession.isDisposed(), true);

  // Post-dispose calls fail safely without throwing
  assert.equal((await bridge.startMaglevTrip({ from: 'maglev-south', to: 'maglev-airport' })).code, 'bridge-disposed');
  assert.equal((await bridge.startRailTrip({ fromStationId: '长沙', toStationId: '树木岭' })).code, 'bridge-disposed');
  assert.equal(bridge.alight().code, 'bridge-disposed');
  assert.doesNotThrow(() => bridge.step(NaN, null));
});

test('concurrent Promise.all([startMaglevTrip, startRailTrip]) allows only 1 trip, 1 debit, and never double-riding', async () => {
  // Case A: Maglev vs Rail
  {
    const debits = [];
    const bridge = createIntercityRailBridge({
      transitData,
      railNetwork,
      onDebitFare: async (payload) => {
        debits.push(payload);
        await new Promise((resolve) => setTimeout(resolve, 15));
        return { ok: true };
      },
    });

    const [maglevRes, railRes] = await Promise.all([
      bridge.startMaglevTrip({ from: 'maglev-south', to: 'maglev-airport', balance: 100 }),
      bridge.startRailTrip({
        fromStationId: '长沙',
        toStationId: '树木岭',
        operationId: 'op-concurrent-1',
        fareTable: VERIFIED_INTERCITY_FARES,
      }),
    ]);

    const results = [maglevRes, railRes];
    const successes = results.filter((r) => r.ok === true);
    const failures = results.filter((r) => r.ok === false);

    assert.equal(successes.length, 1, 'Exactly one concurrent trip start must succeed');
    assert.equal(failures.length, 1, 'Exactly one concurrent trip start must be rejected');
    assert.equal(failures[0].reason, 'trip-in-progress');
    assert.equal(debits.length, 1, 'Concurrent trip start must debit at most once');

    const snap = bridge.getSnapshot();
    const isMaglevRiding = snap.maglev.status === 'riding';
    const isRailRiding = snap.rail.state === 'riding';
    assert.notEqual(isMaglevRiding && isRailRiding, true, 'Maglev and rail must never ride simultaneously');
    assert.equal(isMaglevRiding || isRailRiding, true);
    assert.equal(snap.activeMode, successes[0].mode);

    bridge.dispose();
  }

  // Case B: Rail vs Maglev
  {
    const debits = [];
    const bridge = createIntercityRailBridge({
      transitData,
      railNetwork,
      onDebitFare: async (payload) => {
        debits.push(payload);
        await new Promise((resolve) => setTimeout(resolve, 15));
        return { ok: true };
      },
    });

    const [railRes, maglevRes] = await Promise.all([
      bridge.startRailTrip({
        fromStationId: '长沙',
        toStationId: '树木岭',
        operationId: 'op-concurrent-2',
        fareTable: VERIFIED_INTERCITY_FARES,
      }),
      bridge.startMaglevTrip({ from: 'maglev-south', to: 'maglev-airport', balance: 100 }),
    ]);

    const results = [railRes, maglevRes];
    const successes = results.filter((r) => r.ok === true);
    const failures = results.filter((r) => r.ok === false);

    assert.equal(successes.length, 1);
    assert.equal(failures.length, 1);
    assert.equal(failures[0].reason, 'trip-in-progress');
    assert.equal(debits.length, 1);

    const snap = bridge.getSnapshot();
    assert.notEqual(snap.maglev.status === 'riding' && snap.rail.state === 'riding', true);
    assert.equal(snap.activeMode, successes[0].mode);

    bridge.dispose();
  }
});
