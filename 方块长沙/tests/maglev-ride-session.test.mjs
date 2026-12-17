import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMaglevRideSession, quoteMaglevFare } from '../src/maglev-ride-session.mjs';
import { createMaglevVoxel } from '../src/maglev-voxel.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TRANSIT_JSON_PATH = path.join(ROOT, 'data', 'transit', 'air-maglev-changsha.json');

test('quoteMaglevFare enforces 20 yuan full trip and 10 yuan Langli segments', () => {
  assert.equal(quoteMaglevFare('maglev-south', 'maglev-airport'), 20);
  assert.equal(quoteMaglevFare('maglev-airport', 'maglev-south'), 20);
  assert.equal(quoteMaglevFare('maglev-south', 'maglev-langli'), 10);
  assert.equal(quoteMaglevFare('maglev-langli', 'maglev-south'), 10);
  assert.equal(quoteMaglevFare('maglev-langli', 'maglev-airport'), 10);
  assert.equal(quoteMaglevFare('maglev-airport', 'maglev-langli'), 10);
  assert.equal(quoteMaglevFare('maglev-south', 'maglev-south'), null);
  assert.equal(quoteMaglevFare(null, 'maglev-airport'), null);
  assert.equal(quoteMaglevFare('unknown', 'maglev-airport'), null);
});

test('maglev ride session traverses full state machine, idempotent settle, and separately billed return trip', async () => {
  const transitData = JSON.parse(fs.readFileSync(TRANSIT_JSON_PATH, 'utf8'));
  const model = createMaglevVoxel({ cars: 3 });

  let balance = 50;
  const ledgerCalls = [];
  const seenIds = new Set();

  const session = createMaglevRideSession({
    transitData,
    model,
    cruiseSpeedMps: 200,
    portalTransitionSeconds: 1.0,
    onSettle: async ({ settlementId, amountYuan }) => {
      ledgerCalls.push({ settlementId, amountYuan });
      if (!seenIds.has(settlementId)) {
        seenIds.add(settlementId);
        balance -= amountYuan;
      }
      return { ok: true, balance };
    },
  });

  assert.equal(session.getSnapshot().status, 'idle');

  // Invalid inputs & insufficient funds
  assert.equal(session.buyTicket(null).ok, false);
  assert.equal(session.buyTicket({ fromStationId: 'maglev-south', toStationId: 'maglev-airport', balance: 10 }).code, 'INSUFFICIENT_FUNDS');

  // Buy outbound ticket (20 yuan)
  const ticketRes = session.buyTicket({ fromStationId: 'maglev-south', toStationId: 'maglev-airport', balance });
  assert.equal(ticketRes.ok, true);
  assert.equal(ticketRes.ride.status, 'ticketed');
  assert.equal(ticketRes.ride.fareYuan, 20);

  // Idempotent settlement (calling twice only debits once)
  const [s1, s2] = await Promise.all([session.settle(), session.settle()]);
  assert.equal(s1.ok, true);
  assert.equal(s2.ok, true);
  assert.equal(s1.settlement.settlementId, s2.settlement.settlementId);
  assert.equal(balance, 30);
  const s3 = await session.settle();
  assert.equal(s3.ok, true);
  assert.equal(balance, 30);
  assert.equal(ledgerCalls.length, 1);

  // Boarding -> Riding -> PortalTransition -> ArrivedPortal
  assert.equal(session.board().ride.status, 'boarding');
  assert.equal(session.depart().ride.status, 'riding');

  // Advance across the 5461m in-bounds track at 200 m/s (~28s)
  for (let i = 0; i < 28; i++) {
    session.step(1.0);
  }
  assert.equal(session.getSnapshot().status, 'portalTransition');

  session.step(1.0);
  assert.equal(session.getSnapshot().status, 'arrivedPortal');

  // Return trip from arrivedPortal (billed separately: 20 yuan back to maglev-south)
  const retRes = session.requestReturnTrip({ balance, toStationId: 'maglev-south' });
  assert.equal(retRes.ok, true);
  assert.equal(retRes.ride.status, 'ticketed');
  assert.equal(retRes.ride.direction, 'inbound');
  assert.equal(retRes.ride.fareYuan, 20);
  assert.notEqual(retRes.ride.settlementId, s1.settlement.settlementId);

  const retSettle = await session.settle();
  assert.equal(retSettle.ok, true);
  assert.equal(balance, 10);
  assert.equal(session.getSnapshot().totalPaidYuan, 40);

  assert.equal(session.board().ride.status, 'boarding');
  assert.equal(session.depart().ride.status, 'riding');
  for (let i = 0; i < 28; i++) {
    session.step(1.0);
  }
  assert.equal(session.getSnapshot().status, 'arrived');
  assert.equal(session.finishRide().ride.status, 'idle');

  session.dispose();
  assert.equal(session.isDisposed(), true);
  assert.equal(model.isDisposed(), true);
  assert.doesNotThrow(() => session.dispose());
  assert.doesNotThrow(() => session.step(NaN));
});

test('maglev ride session blocks return/new trip before settlement and guards async settlement against cross-trip corruption', async () => {
  const transitData = JSON.parse(fs.readFileSync(TRANSIT_JSON_PATH, 'utf8'));
  let balance = 100;
  let resolveOutboundSettle;
  const seenPayloads = [];

  const session = createMaglevRideSession({
    transitData,
    cruiseSpeedMps: 200,
    portalTransitionSeconds: 1.0,
    onSettle: (payload) => {
      seenPayloads.push(payload);
      if (payload.tripSeq === 1) {
        return new Promise((resolve) => {
          resolveOutboundSettle = () => {
            balance -= payload.amountYuan;
            resolve({ ok: true, balance });
          };
        });
      }
      balance -= payload.amountYuan;
      return Promise.resolve({ ok: true, balance });
    },
  });

  // Trip 1: outbound south -> airport without settling yet
  const t1 = session.buyTicket({ fromStationId: 'maglev-south', toStationId: 'maglev-airport', balance });
  assert.equal(t1.ok, true);
  assert.equal(t1.ride.tripSeq, 1);
  assert.equal(session.board().ok, true);
  assert.equal(session.depart().ok, true);
  for (let i = 0; i < 29; i++) session.step(1.0);
  assert.equal(session.getSnapshot().status, 'arrivedPortal');

  // Unsettled trip must block return ticket and new ticket
  assert.deepEqual(session.requestReturnTrip({ balance }), { ok: false, code: 'settlement-pending' });
  assert.deepEqual(
    session.buyTicket({ fromStationId: 'maglev-airport', toStationId: 'maglev-south', balance }),
    { ok: false, code: 'settlement-pending' },
  );

  // Start async settlement; while pending, return ticket must still be rejected
  const pendingPromise = session.settle();
  assert.deepEqual(session.requestReturnTrip({ balance }), { ok: false, code: 'settlement-pending' });
  await Promise.resolve();
  assert.equal(seenPayloads.length, 1);
  assert.equal(seenPayloads[0].tripSeq, 1);
  assert.equal(seenPayloads[0].settlementId, t1.ride.settlementId);
  assert.deepEqual(session.requestReturnTrip({ balance }), { ok: false, code: 'settlement-pending' });

  // Finish async settlement for trip 1
  resolveOutboundSettle();
  const s1 = await pendingPromise;
  assert.equal(s1.ok, true);
  assert.equal(s1.settlement.settled, true);
  assert.equal(s1.settlement.tripSeq, 1);
  assert.equal(session.getSnapshot().settlement.settled, true);
  assert.equal(balance, 80);

  // Now return trip (tripSeq = 2) is allowed and billed separately
  const t2 = session.requestReturnTrip({ balance, toStationId: 'maglev-south' });
  assert.equal(t2.ok, true);
  assert.equal(t2.ride.tripSeq, 2);
  assert.notEqual(t2.ride.settlementId, t1.ride.settlementId);
  assert.equal(t2.ride.settlement, null);

  const s2 = await session.settle();
  assert.equal(s2.ok, true);
  assert.equal(s2.settlement.settled, true);
  assert.equal(s2.settlement.tripSeq, 2);
  assert.equal(balance, 60);
  assert.equal(session.getSnapshot().totalPaidYuan, 40);

  // Stale async settlement callback resolving after dispose must not corrupt state
  let resolveStale;
  const staleSession = createMaglevRideSession({
    transitData,
    onSettle: () => new Promise((resolve) => {
      resolveStale = () => resolve({ ok: true });
    }),
  });
  assert.equal(
    staleSession.buyTicket({ fromStationId: 'maglev-south', toStationId: 'maglev-langli', balance: 50 }).ok,
    true,
  );
  const stalePromise = staleSession.settle();
  await Promise.resolve();
  staleSession.dispose();
  resolveStale();
  const staleRes = await stalePromise;
  assert.equal(staleRes.ok, false);
  assert.equal(staleRes.code, 'stale-settlement');
  assert.equal(staleSession.getSnapshot().settlement, null);
  assert.equal(staleSession.getSnapshot().totalPaidYuan, 0);
});

test('maglev direction uses station order so Langli -> Airport is outbound (eastbound) and Airport -> Langli is inbound (westbound)', async () => {
  const transitData = JSON.parse(fs.readFileSync(TRANSIT_JSON_PATH, 'utf8'));
  const session = createMaglevRideSession({
    transitData,
    cruiseSpeedMps: 200,
    portalTransitionSeconds: 1.0,
    onSettle: async () => ({ ok: true }),
  });

  // Langli (1) -> Airport (2): must be outbound (eastbound, x increasing toward airport)
  const east = session.buyTicket({ fromStationId: 'maglev-langli', toStationId: 'maglev-airport', balance: 50 });
  assert.equal(east.ok, true);
  assert.equal(east.ride.direction, 'outbound');
  assert.equal(east.ride.fareYuan, 10);
  assert.equal((await session.settle()).ok, true);

  const startEastX = session.getSnapshot().position.x;
  assert.equal(session.board().ok, true);
  assert.equal(session.depart().ok, true);
  session.step(2.0);
  const midEastX = session.getSnapshot().position.x;
  assert.ok(midEastX > startEastX, `expected eastbound x to increase (${startEastX} -> ${midEastX})`);

  for (let i = 0; i < 28; i++) session.step(1.0);
  assert.equal(session.getSnapshot().status, 'arrivedPortal');

  // Airport (2) -> Langli (1): must be inbound (westbound, x decreasing toward south station)
  const west = session.requestReturnTrip({ balance: 40, toStationId: 'maglev-langli' });
  assert.equal(west.ok, true);
  assert.equal(west.ride.direction, 'inbound');
  assert.equal(west.ride.fareYuan, 10);
  assert.equal((await session.settle()).ok, true);

  const startWestX = session.getSnapshot().position.x;
  assert.equal(session.board().ok, true);
  assert.equal(session.depart().ok, true);
  session.step(2.0);
  const midWestX = session.getSnapshot().position.x;
  assert.ok(midWestX < startWestX, `expected westbound x to decrease (${startWestX} -> ${midWestX})`);

  for (let i = 0; i < 28; i++) session.step(1.0);
  assert.equal(session.getSnapshot().status, 'arrived');
});

test('maglev session filters null, non-object, and non-finite track points without throwing TypeError', () => {
  const dirtyTransitData = {
    maglev: {
      stations: [null, 'bad'],
      track: {
        points: [
          null,
          undefined,
          42,
          'not-a-point',
          {},
          { world: null },
          { world: { x: NaN, z: 5000 } },
          { world: { x: Infinity, z: 5000 } },
          { outOfBounds: true, world: { x: 15000, z: 2000 } },
          { outOfBounds: false, world: { x: 6100, z: 5300 } },
          { outOfBounds: false, world: { x: 9100, z: 4500 } },
        ],
        worldEntryBoundary: { x: 10300, z: 4200 },
      },
    },
  };

  assert.doesNotThrow(() => {
    const session = createMaglevRideSession({
      transitData: dirtyTransitData,
      onSettle: async () => ({ ok: true }),
    });
    const snap = session.getSnapshot();
    assert.equal(snap.position.x, 6100);
    assert.equal(snap.position.z, 5300);
    assert.ok(snap.inBoundsTotalMeters > 0);
  });

  // All invalid points safely fall back to default path
  const allBadTransitData = {
    maglev: {
      track: {
        points: [null, undefined, 123, { world: { x: NaN, z: null } }],
        worldEntryBoundary: null,
      },
    },
  };

  assert.doesNotThrow(() => {
    const session = createMaglevRideSession({
      transitData: allBadTransitData,
      onSettle: async () => ({ ok: true }),
    });
    assert.ok(session.getSnapshot().inBoundsTotalMeters > 0);
  });
});
