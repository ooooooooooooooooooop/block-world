import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadRailNetwork } from '../src/rail-network.mjs';
import { createRailRideSession } from '../src/rail-ride-session.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.resolve(__dirname, '../data/transit/rail-changsha.json');
const network = loadRailNetwork(JSON.parse(fs.readFileSync(DATA_PATH, 'utf8')));

const VERIFIED_TEST_FARES = {
  verified: true,
  pairs: {
    '长沙->暮云': 11,
    '长沙->树木岭': 5,
    '长沙->洞井': 7,
  },
};

test('begin() returns fare-unverified when official fares are unverified and never debits', () => {
  let debits = 0;
  const session = createRailRideSession({
    network,
    debitFare: () => {
      debits += 1;
      return { ok: true };
    },
  });

  const res = session.begin({ fromStationId: '长沙', toStationId: '树木岭' });
  assert.equal(res.ok, false);
  assert.equal(res.code, 'fare-unverified');
  assert.equal(session.getState(), 'idle');
  assert.equal(debits, 0);

  // Out-of-bounds HSR destination is blocked without debit
  const oob = session.begin({ fromStationId: '长沙南', toStationId: '广州南', fareTable: VERIFIED_TEST_FARES });
  assert.equal(oob.ok, false);
  assert.equal(oob.code, 'out-of-bounds-not-sellable');
  assert.equal(debits, 0);
});

test('full state machine idle -> ticketed -> gateIn -> onPlatform -> boarding -> riding <-> dwelling -> alighting', () => {
  const transitions = [];
  let debitCalls = 0;
  let balance = 50;

  const session = createRailRideSession({
    network,
    fareTable: VERIFIED_TEST_FARES,
    boardingDurationSec: 2,
    dwellDurationSec: 5,
    debitFare: ({ amount }) => {
      debitCalls += 1;
      if (balance < amount) return { ok: false, code: 'insufficient-funds' };
      balance -= amount;
      return { ok: true };
    },
    onTransition: ev => transitions.push(`${ev.from}->${ev.to}`),
  });

  // Ticket purchase + idempotent replay with same operationId
  const b1 = session.begin({ fromStationId: '长沙', toStationId: '洞井', operationId: 'op-rail-001' });
  assert.equal(b1.ok, true);
  assert.equal(b1.state, 'ticketed');
  assert.equal(debitCalls, 1);
  assert.equal(balance, 43);

  const b2 = session.begin({ fromStationId: '长沙', toStationId: '洞井', operationId: 'op-rail-001' });
  assert.equal(b2.ok, true);
  assert.equal(b2.idempotent, true);
  assert.equal(debitCalls, 1);
  assert.equal(balance, 43);

  // Gate -> platform -> boarding -> riding
  assert.equal(session.gateIn().state, 'gateIn');
  assert.equal(session.enterPlatform().state, 'onPlatform');
  assert.equal(session.board().state, 'boarding');

  // Auto-transition boarding -> riding via update
  session.update(2.5);
  assert.equal(session.getState(), 'riding');

  // Advance until first intermediate stop (树木岭) -> dwelling
  for (let i = 0; i < 40 && session.getState() === 'riding'; i++) {
    session.update(10);
  }
  assert.equal(session.getState(), 'dwelling');
  assert.equal(session.getSnapshot().currentStop.name, '树木岭');

  // Dwell completes -> back to riding (riding <-> dwelling)
  session.update(6);
  assert.equal(session.getState(), 'riding');

  // Reject alight while train is moving
  const movingAlight = session.alight();
  assert.equal(movingAlight.ok, false);
  assert.equal(movingAlight.code, 'train-in-motion');

  // skipToNextStop through remaining stops until destination (洞井) -> alighting
  let guard = 0;
  while (session.getState() !== 'alighting' && guard < 10) {
    const skipped = session.skipToNextStop();
    assert.equal(skipped.ok, true);
    guard += 1;
  }
  assert.equal(session.getState(), 'alighting');
  assert.equal(session.getSnapshot().alightedStop.name, '洞井');
  assert.equal(session.getSnapshot().earlyAlight, false);

  const al = session.alight();
  assert.equal(al.ok, true);
  assert.equal(al.state, 'alighting');

  assert.equal(session.finish().state, 'idle');
  assert.ok(transitions.includes('idle->ticketed'));
  assert.ok(transitions.includes('ticketed->gateIn'));
  assert.ok(transitions.includes('gateIn->onPlatform'));
  assert.ok(transitions.includes('onPlatform->boarding'));
  assert.ok(transitions.includes('boarding->riding'));
  assert.ok(transitions.includes('riding->dwelling'));
  assert.ok(transitions.includes('dwelling->riding'));
  assert.ok(transitions.includes('dwelling->alighting') || transitions.includes('riding->alighting'));
});

test('early alight during dwelling and idempotent dispose + defensive inputs', () => {
  const session = createRailRideSession({ network, fareTable: VERIFIED_TEST_FARES });
  assert.equal(session.begin(null).ok, false);
  assert.equal(session.begin({ fromStationId: '长沙', toStationId: '暮云' }).ok, true);
  session.gateIn();
  session.enterPlatform();
  session.board();
  session.skipToNextStop(); // 树木岭 (intermediate)
  assert.equal(session.getState(), 'dwelling');

  const early = session.alight();
  assert.equal(early.ok, true);
  assert.equal(early.earlyAlight, true);
  assert.equal(early.alightedStop.name, '树木岭');

  // NaN dt update is safely ignored
  assert.equal(session.update(NaN).ok, true);

  // Idempotent dispose
  const d1 = session.dispose();
  const d2 = session.dispose();
  assert.equal(d1.ok, true);
  assert.equal(d1.alreadyDisposed, false);
  assert.equal(d2.ok, true);
  assert.equal(d2.alreadyDisposed, true);
  assert.equal(session.isDisposed(), true);
  assert.equal(session.begin({ fromStationId: '长沙', toStationId: '树木岭' }).code, 'session-disposed');

  // Null options to factory
  const bad = createRailRideSession(null);
  assert.equal(bad.begin({ fromStationId: '长沙', toStationId: '树木岭' }).code, 'invalid-rail-network');
  bad.dispose();
});

test('async Promise onSettle waits in settling, tickets on resolve, rolls back on reject/false, and prevents stale cross-trip writes', async () => {
  const transitions = [];
  let settleCalls = 0;
  let balance = 20;
  const resolvers = [];

  const session = createRailRideSession({
    network,
    fareTable: VERIFIED_TEST_FARES,
    onSettle: (payload) => {
      settleCalls += 1;
      return new Promise((resolve, reject) => {
        resolvers.push({ payload, resolve, reject });
      });
    },
    onTransition: ev => transitions.push(`${ev.from}->${ev.to}`),
  });

  // 1. Async happy path: idle -> settling -> ticketed
  const p1 = session.begin({ fromStationId: '长沙', toStationId: '树木岭', operationId: 'op-async-001' });
  assert.equal(p1.ok, true);
  assert.equal(p1.pending, true);
  assert.equal(p1.code, 'settlement-pending');
  assert.equal(p1.state, 'settling');
  assert.equal(p1.status, 'settling');
  assert.equal(typeof p1.promise?.then, 'function');
  assert.equal(session.getState(), 'settling');
  assert.equal(settleCalls, 1);

  // Idempotent retry while settling returns same pending promise without double debit
  const p1Dup = session.begin({ fromStationId: '长沙', toStationId: '树木岭', operationId: 'op-async-001' });
  assert.equal(p1Dup.ok, true);
  assert.equal(p1Dup.pending, true);
  assert.equal(p1Dup.idempotent, true);
  assert.equal(p1Dup.promise, p1.promise);
  assert.equal(settleCalls, 1);

  // Conflicting route with same operationId while settling is rejected
  const p1Conflict = session.begin({ fromStationId: '长沙', toStationId: '洞井', operationId: 'op-async-001' });
  assert.equal(p1Conflict.ok, false);
  assert.equal(p1Conflict.code, 'settlement-conflict');

  // Resolve async debit
  balance -= resolvers[0].payload.fareYuan;
  resolvers[0].resolve({ ok: true });
  const settled1 = await p1.promise;
  assert.equal(settled1.ok, true);
  assert.equal(settled1.state, 'ticketed');
  assert.equal(session.getState(), 'ticketed');
  assert.equal(session.getSnapshot().receipt.fareYuan, 5);
  assert.equal(balance, 15);
  assert.ok(transitions.includes('idle->settling'));
  assert.ok(transitions.includes('settling->ticketed'));

  // Finish trip back to idle
  session.gateIn();
  session.enterPlatform();
  session.board();
  session.skipToNextStop();
  session.alight();
  assert.equal(session.finish().state, 'idle');

  // 2. Async failure (ok: false) rolls back to idle and records settlementError
  const pFail = session.begin({ fromStationId: '长沙', toStationId: '洞井', operationId: 'op-async-fail' });
  assert.equal(pFail.pending, true);
  resolvers[1].resolve({ ok: false, code: 'insufficient-funds' });
  const failRes = await pFail.promise;
  assert.equal(failRes.ok, false);
  assert.equal(failRes.code, 'insufficient-funds');
  assert.equal(session.getState(), 'idle');
  assert.equal(session.getSnapshot().settlementError, 'insufficient-funds');
  assert.equal(session.getSnapshot().ticket, null);

  // 3. Async rejection rolls back to idle and records settlementError
  const pRej = session.begin({ fromStationId: '长沙', toStationId: '洞井', operationId: 'op-async-rej' });
  assert.equal(pRej.pending, true);
  resolvers[2].reject(new Error('ledger-timeout'));
  const rejRes = await pRej.promise;
  assert.equal(rejRes.ok, false);
  assert.equal(rejRes.code, 'payment-error');
  assert.equal(session.getState(), 'idle');
  assert.equal(session.getSnapshot().settlementError, 'ledger-timeout');

  // 4. Stale cross-trip protection via tripSeq: cancel trip A, start & settle trip B, then late resolve trip A
  const pStaleA = session.begin({ fromStationId: '长沙', toStationId: '树木岭', operationId: 'op-stale-A' });
  assert.equal(pStaleA.pending, true);
  assert.equal(session.cancelSettlement().state, 'idle');

  const pFreshB = session.begin({ fromStationId: '长沙', toStationId: '洞井', operationId: 'op-fresh-B' });
  assert.equal(pFreshB.pending, true);
  assert.ok(pFreshB.tripSeq > pStaleA.tripSeq);

  // Complete trip B first (7 yuan)
  resolvers[4].resolve({ ok: true });
  const resB = await pFreshB.promise;
  assert.equal(resB.ok, true);
  assert.equal(session.getState(), 'ticketed');
  assert.equal(session.getSnapshot().ticket.settlementId, 'op-fresh-B');
  assert.equal(session.getSnapshot().receipt.fareYuan, 7);

  // Late resolve of trip A (5 yuan) must be ignored and never overwrite trip B
  resolvers[3].resolve({ ok: true });
  const resA = await pStaleA.promise;
  assert.equal(resA.ok, false);
  assert.equal(resA.code, 'stale-settlement');
  assert.equal(session.getState(), 'ticketed');
  assert.equal(session.getSnapshot().ticket.settlementId, 'op-fresh-B');
  assert.equal(session.getSnapshot().receipt.fareYuan, 7);

  // 5. Disposed during settling ignores late resolve
  const session2 = createRailRideSession({
    network,
    fareTable: VERIFIED_TEST_FARES,
    onSettle: () => new Promise((resolve) => {
      resolvers.push({ resolve });
    }),
  });
  const pDisposed = session2.begin({ fromStationId: '长沙', toStationId: '树木岭', operationId: 'op-disposed' });
  assert.equal(pDisposed.pending, true);
  session2.dispose();
  resolvers[resolvers.length - 1].resolve({ ok: true });
  const disposedRes = await pDisposed.promise;
  assert.equal(disposedRes.ok, false);
  assert.equal(disposedRes.code, 'stale-settlement');
  assert.equal(session2.isDisposed(), true);
  assert.equal(session2.getState(), 'idle');
  assert.equal(session2.getSnapshot().ticket, null);
  assert.equal(session2.getSnapshot().receipt, null);
});

test('reusing an operationId for a different route or higher fare strictly returns settlement-conflict and never reuses old 5 yuan receipt', () => {
  let debitCalls = 0;
  let totalDebited = 0;

  const session = createRailRideSession({
    network,
    fareTable: VERIFIED_TEST_FARES,
    onSettle: ({ fareYuan }) => {
      debitCalls += 1;
      totalDebited += fareYuan;
      return { ok: true };
    },
  });

  // Trip 1: 长沙 -> 树木岭 (5 yuan) with operationId 'op-fp-001'
  const t1 = session.begin({ fromStationId: '长沙', toStationId: '树木岭', operationId: 'op-fp-001' });
  assert.equal(t1.ok, true);
  assert.equal(t1.receipt.fareYuan, 5);
  assert.equal(debitCalls, 1);
  assert.equal(totalDebited, 5);

  // While still ticketed, same operationId with different route must conflict
  const ticketedConflict = session.begin({ fromStationId: '长沙', toStationId: '洞井', operationId: 'op-fp-001' });
  assert.equal(ticketedConflict.ok, false);
  assert.equal(ticketedConflict.code, 'settlement-conflict');
  assert.equal(debitCalls, 1);

  // Complete trip 1 and return to idle
  session.gateIn();
  session.enterPlatform();
  session.board();
  session.skipToNextStop();
  session.alight();
  assert.equal(session.finish().state, 'idle');

  // Reuse 'op-fp-001' for different route (长沙 -> 洞井, 7 yuan): MUST return settlement-conflict
  const routeConflict = session.begin({ fromStationId: '长沙', toStationId: '洞井', operationId: 'op-fp-001' });
  assert.equal(routeConflict.ok, false);
  assert.equal(routeConflict.code, 'settlement-conflict');
  assert.equal(session.getState(), 'idle');
  assert.equal(session.getSnapshot().ticket, null);
  assert.equal(session.getSnapshot().receipt, null);
  assert.equal(debitCalls, 1);
  assert.equal(totalDebited, 5);

  // Reuse 'op-fp-001' for same route but different fare (8 yuan): MUST return settlement-conflict
  const fareConflict = session.begin({
    fromStationId: '长沙',
    toStationId: '树木岭',
    operationId: 'op-fp-001',
    fareTable: {
      verified: true,
      pairs: { '长沙->树木岭': 8 },
    },
  });
  assert.equal(fareConflict.ok, false);
  assert.equal(fareConflict.code, 'settlement-conflict');
  assert.equal(session.getState(), 'idle');
  assert.equal(debitCalls, 1);

  // Exact same operationId + exact same { fromStopId, toStopId, fareYuan } is idempotent replay
  const exactReplay = session.begin({ fromStationId: '长沙', toStationId: '树木岭', operationId: 'op-fp-001' });
  assert.equal(exactReplay.ok, true);
  assert.equal(exactReplay.idempotent, true);
  assert.equal(exactReplay.state, 'ticketed');
  assert.equal(exactReplay.receipt.fareYuan, 5);
  assert.equal(debitCalls, 1);
  assert.equal(totalDebited, 5);
});
