import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  azimuthToDirection,
  computeAirVisibility,
  createAirTrafficScheduler,
} from '../src/air-traffic.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TRANSIT_JSON_PATH = path.join(ROOT, 'data', 'transit', 'air-maglev-changsha.json');

test('extracted changsha-transit/v1 dataset has real OSM runways, T1-T3, and maglev bounds', () => {
  const data = JSON.parse(fs.readFileSync(TRANSIT_JSON_PATH, 'utf8'));
  assert.equal(data.schemaVersion, 'changsha-transit/v1');
  assert.equal(data.airport.sourceTag, 'osm-mapped');
  assert.equal(data.airport.iata, 'CSX');
  assert.equal(data.airport.icao, 'ZGHA');

  const terminalCodes = data.airport.terminals.map(t => t.code).sort();
  assert.deepEqual(terminalCodes, ['T1', 'T2', 'T3']);
  for (const term of data.airport.terminals) {
    assert.equal(term.sourceTag, 'osm-mapped');
    assert.equal(term.outOfBounds, true);
    assert.ok(Number.isFinite(term.world.x) && Number.isFinite(term.world.z));
  }

  const activeRunways = data.airport.runways.filter(r => r.active);
  assert.equal(activeRunways.length, 2);
  for (const rwy of activeRunways) {
    assert.equal(rwy.sourceTag, 'osm-mapped');
    assert.ok(rwy.azimuthDeg > 170 && rwy.azimuthDeg < 185, `Unexpected runway azimuth ${rwy.azimuthDeg}`);
  }

  const stations = data.maglev.stations;
  assert.equal(stations.length, 3);
  assert.equal(stations[0].outOfBounds, false); // 磁浮高铁站
  assert.equal(stations[1].outOfBounds, true);  // 磁浮㮾梨
  assert.equal(stations[2].outOfBounds, true);  // 磁浮机场站
  assert.equal(data.maglev.fares.fullFareYuan, 20);
  assert.equal(data.maglev.fares.partialFareYuan, 10);
});

test('createAirTrafficScheduler produces deterministic authored-local tracks along real runway azimuth', () => {
  const data = JSON.parse(fs.readFileSync(TRANSIT_JSON_PATH, 'utf8'));
  const s1 = createAirTrafficScheduler({ runways: data.airport.runways, seed: 42 });
  const s2 = createAirTrafficScheduler({ runways: data.airport.runways, seed: 42 });

  assert.equal(s1.sourceTag, 'authored-local');
  assert.equal(s1.runwayCount, 2);
  assert.equal(s1.flightCount, 6);

  const snap1 = s1.update(1.5, 18.2, 'clear');
  const snap2 = s2.update(1.5, 18.2, 'clear');
  assert.deepEqual(snap1, snap2);

  for (const f of snap1) {
    assert.equal(f.sourceTag, 'authored-local');
    assert.equal(f.lights.navPortRed.color, 0xff2a2a);
    assert.equal(f.lights.navStarboardGreen.color, 0x26e65a);
    assert.equal(f.lights.tailWhite.color, 0xf4f7ff);
    assert.equal(f.lights.strobe.color, 0xffffff);
    assert.equal(f.lights.beacon.color, 0xff1e1e);
  }

  // Evening high-altitude overflight should activate contrail
  const overflights = snap1.filter(f => f.mode === 'overflight');
  assert.ok(overflights.length > 0);
  assert.ok(overflights.every(f => f.contrail.active && f.contrail.opacity > 0));
});

test('rain and night attenuate air visibility without altering global state', () => {
  const clearDay = computeAirVisibility(12, 'clear');
  const rainDay = computeAirVisibility(12, 'rain');
  const stormNight = computeAirVisibility(23, 'storm');
  assert.equal(clearDay, 1);
  assert.ok(rainDay < clearDay);
  assert.ok(stormNight < rainDay);

  const dirSouth = azimuthToDirection(180);
  assert.ok(Math.abs(dirSouth.x) < 1e-9 && Math.abs(dirSouth.z - 1) < 1e-9);
});

test('air-traffic scheduler strictly defends against null, non-object, and NaN inputs', () => {
  const empty = createAirTrafficScheduler(null);
  assert.equal(empty.runwayCount, 0);
  assert.deepEqual(empty.update(NaN, NaN, null), []);

  const data = JSON.parse(fs.readFileSync(TRANSIT_JSON_PATH, 'utf8'));
  const sched = createAirTrafficScheduler({ runways: [null, 'bad', ...data.airport.runways], seed: NaN });
  assert.equal(sched.runwayCount, 2);
  const snap = sched.update(NaN, Infinity, { kind: 'rain', rain: NaN, fog: NaN });
  assert.equal(snap.length, 6);
  for (const f of snap) {
    assert.ok(Number.isFinite(f.position.x) && Number.isFinite(f.position.y) && Number.isFinite(f.position.z));
  }
});
