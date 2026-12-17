import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createRailAmbientScheduler, loadRailNetwork } from '../src/rail-network.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.resolve(__dirname, '../data/transit/rail-changsha.json');

function readRawJson() {
  const buf = fs.readFileSync(DATA_PATH);
  // UTF-8 without BOM
  assert.ok(!(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf), 'rail-changsha.json must be UTF-8 without BOM');
  return JSON.parse(buf.toString('utf8'));
}

test('loadRailNetwork parses changsha-transit/v1 with required stations, services, and outOfBounds exits', () => {
  const raw = readRawJson();
  const network = loadRailNetwork(raw);
  assert.equal(network.ok, true);
  assert.equal(network.valid, true);
  assert.equal(network.schema, 'changsha-transit/v1');

  const requiredStations = [
    '长沙', '长沙南', '长沙东', '树木岭', '香樟路', '湘府路',
    '洞井', '先锋', '暮云', '开福寺', '观沙岭', '谷山', '麓谷',
  ];
  for (const name of requiredStations) {
    const st = network.getStation(name);
    assert.ok(st, `Expected station ${name} to exist`);
    assert.equal(st.inBounds, true);
    assert.ok(Number.isFinite(st.position.x) && Number.isFinite(st.position.z));
  }

  assert.ok(network.getLinesByService('intercity').length >= 2);
  assert.ok(network.getLinesByService('high-speed').length >= 2);
  assert.ok(network.getLinesByService('conventional').length >= 2);

  assert.ok(network.outOfBoundsExits.length > 0);
  for (const ex of network.outOfBoundsExits) {
    assert.equal(ex.sellable, false);
    assert.equal(ex.ambientOnly, true);
    assert.ok(ex.remoteTerminal.length > 0);
    assert.ok(Number.isFinite(ex.exitPoint.x) && Number.isFinite(ex.exitPoint.z));
  }
  assert.equal(network.isOutOfBoundsDestination('广州南'), true);
  assert.equal(network.isOutOfBoundsDestination('北京丰台'), true);
});

test('intercity route finding supports direct and hub-transfer trips, while blocking unverified & out-of-bounds fares', () => {
  const network = loadRailNetwork(readRawJson());

  const direct = network.findIntercityRoute('长沙', '暮云');
  assert.equal(direct.ok, true);
  assert.equal(direct.service, 'intercity');
  assert.ok(direct.stops.length >= 6);
  assert.ok(direct.distanceMeters > 10000);

  const transfer = network.findIntercityRoute('观沙岭', '树木岭');
  assert.equal(transfer.ok, true);
  assert.equal(transfer.transferStation?.name, '长沙');
  assert.ok(transfer.stops.some(s => s.name === '开福寺'));
  assert.ok(transfer.stops.some(s => s.name === '树木岭'));

  // Default dataset has unverified intercity fares
  const unverified = network.quoteFare('长沙', '树木岭');
  assert.equal(unverified.ok, false);
  assert.equal(unverified.code, 'fare-unverified');
  assert.equal(unverified.verified, false);

  // Out-of-bounds HSR destination is never sellable
  const oob = network.quoteFare('长沙南', '广州南');
  assert.equal(oob.ok, false);
  assert.equal(oob.code, 'out-of-bounds-not-sellable');
  assert.equal(oob.sellable, false);

  // Verified fare table succeeds
  const verified = network.quoteFare('长沙', '树木岭', {
    fareTable: { verified: true, pairs: { '长沙->树木岭': 5 } },
  });
  assert.equal(verified.ok, true);
  assert.equal(verified.verified, true);
  assert.equal(verified.amount, 5);
  assert.equal(verified.currency, 'CNY');
});

test('createRailAmbientScheduler is deterministic by seed and marks schedules authored-local', () => {
  const network = loadRailNetwork(readRawJson());
  const a = createRailAmbientScheduler({ network, seed: 424242 });
  const b = createRailAmbientScheduler({ network, seed: 424242 });

  const posesA1 = a.update(1.5, 9.5);
  const posesB1 = b.update(1.5, 9.5);
  assert.ok(posesA1.length > 0);
  assert.deepEqual(posesA1, posesB1);

  for (const p of posesA1) {
    assert.equal(p.scheduleSource, 'authored-local');
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
    assert.ok(Number.isFinite(p.yaw));
    assert.ok(['high-speed', 'intercity', 'conventional'].includes(p.service));
  }

  // Night window has fewer active trains than daytime peak
  const nightPoses = a.update(1.0, 2.5);
  assert.ok(nightPoses.length < posesA1.length);
});

test('rail-network strictly defends against null, non-object, and NaN inputs', () => {
  for (const bad of [null, undefined, 123, 'bad', [], { schema: 'wrong' }]) {
    const net = loadRailNetwork(bad);
    assert.equal(net.ok, false);
    assert.equal(net.valid, false);
    assert.equal(net.getStation('长沙'), null);
    assert.equal(net.sampleLinePose('x', NaN), null);
    assert.equal(net.quoteFare('a', 'b').ok, false);
  }

  const net = loadRailNetwork(readRawJson());
  assert.equal(net.getStation(null), null);
  assert.equal(net.getLine(undefined), null);
  assert.equal(net.sampleLinePose(net.lines[0].id, NaN), null);
  assert.equal(net.findIntercityRoute(null, '长沙').ok, false);

  const sched = createRailAmbientScheduler(null);
  assert.deepEqual(sched.update(NaN, NaN), []);

  const validSched = createRailAmbientScheduler({ network: net, seed: NaN });
  const poses = validSched.update(NaN, NaN);
  assert.ok(Array.isArray(poses));
});
