import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

import { CLEARANCE_STANDARDS } from '../src/clearance-standards.mjs';
import { createStreetLife } from '../src/street-life.mjs';
import { emitTea } from '../src/r20-tea.mjs';
import { createBusStopKit } from '../src/bus-stop-kit.mjs';
import { FURNITURE_PROFILES, FURNITURE_VARIANTS } from '../src/street-furniture.mjs';
import { PUBLIC_FACILITY_SPECS, assemblePublicFacilityParts } from '../src/public-facility-details.mjs';
import { buildStationNameSign } from '../src/metro-station-kit.mjs';
import { ensureChangshaBuildingInteriors, VENUES } from '../src/venue-registry.mjs';
import { createVenueInstance } from '../src/venue-runtime.mjs';

await ensureChangshaBuildingInteriors();

const readText = (relPath) => readFileSync(new URL(relPath, import.meta.url), 'utf8');
const streetLifeCatalog = JSON.parse(readText('../data/street-life.json'));

function mockDrawingCanvas() {
  const ctx = {
    fillRect() {},
    strokeRect() {},
    fillText() {},
    drawImage() {},
  };
  return { getContext: () => ctx };
}

function getBoxYBounds(mesh) {
  const h = mesh.geometry?.parameters?.height ?? 1;
  const scaledH = h * Math.abs(mesh.scale.y);
  return {
    minY: mesh.position.y - scaledH / 2,
    maxY: mesh.position.y + scaledH / 2,
    height: scaledH,
  };
}

test('CLEARANCE_STANDARDS is frozen, pure JS, and matches human-scale 1.74m contract', () => {
  assert.equal(Object.isFrozen(CLEARANCE_STANDARDS), true);
  assert.equal(CLEARANCE_STANDARDS.EYE_HEIGHT_REF, 1.74);
  assert.equal(CLEARANCE_STANDARDS.STALL_SIGN_BOTTOM_MIN, 2.45);
  assert.equal(CLEARANCE_STANDARDS.BUS_CANOPY_BOTTOM_MIN, 2.90);
  assert.equal(CLEARANCE_STANDARDS.METRO_STATION_SIGN_BOTTOM_MIN, 2.45);
  assert.equal(CLEARANCE_STANDARDS.METRO_EXIT_HEADER_MIN, 2.85);
  assert.equal(CLEARANCE_STANDARDS.VENUE_DOOR_HEIGHT_MIN, 2.45);

  const src = readText('../src/clearance-standards.mjs');
  assert.doesNotMatch(src, /\b(import|from\s+['"]three['"]|THREE|window|document|PointLight|requestAnimationFrame)\b/);
});

test('1. street food stalls (tea, tofu, noodles) meet STALL_SIGN_BOTTOM_MIN and canopy clearance', () => {
  const kindsChecked = new Set();
  for (const kind of ['tea', 'tofu', 'noodles']) {
    const source = streetLifeCatalog.spots.find((s) => s.kind === kind);
    assert.ok(source, `missing sample spot for kind=${kind}`);
    kindsChecked.add(kind);

    const spot = { ...source, x: 0, z: 0, yaw: 0 };
    const kit = createStreetLife({ ...streetLifeCatalog, spots: [spot] }, { createCanvas: mockDrawingCanvas });
    const baseY = 10;
    const root = kit.mountChunk({ key: `clearance-${kind}`, originX: 0, originZ: 0, group: new THREE.Group() }, [{ spot, y: baseY }]);

    const mergedMesh = root.children.find((o) => o.isMesh);
    assert.ok(mergedMesh, `${kind}: expected merged street-life mesh`);

    const pos = mergedMesh.geometry.attributes.position;
    const uv = mergedMesh.geometry.attributes.uv;
    const whiteU = uv.getX(0);
    const whiteV = uv.getY(0);

    // Check canopy bottom level (2.56m) in body vertices
    const bodyLevels = [];
    const signYValues = [];
    for (let i = 0; i < pos.count; i++) {
      const relY = pos.getY(i) - baseY;
      const isSignVertex = Math.abs(uv.getX(i) - whiteU) > 1e-6 || Math.abs(uv.getY(i) - whiteV) > 1e-6;
      if (isSignVertex) signYValues.push(relY);
      else bodyLevels.push(relY);
    }

    assert.ok(
      bodyLevels.some((y) => Math.abs(y - 2.56) < 1e-4),
      `${kind}: expected canopyBottom at 2.56m`
    );

    // Check sign face quad bottom >= STALL_SIGN_BOTTOM_MIN (2.45m)
    assert.ok(signYValues.length >= 8, `${kind}: expected double-sided sign quad vertices`);
    const signMinY = Math.min(...signYValues);
    assert.ok(
      signMinY >= CLEARANCE_STANDARDS.STALL_SIGN_BOTTOM_MIN - 1e-5,
      `${kind}: sign bottom ${signMinY.toFixed(4)}m < ${CLEARANCE_STANDARDS.STALL_SIGN_BOTTOM_MIN}m`
    );

    kit.dispose();
  }
  assert.deepEqual([...kindsChecked].sort(), ['noodles', 'tea', 'tofu']);

  // Verify r20-tea jade lip sits flush against sign frame bottom (2.45m) with LED strip directly below
  const teaSpot = streetLifeCatalog.spots.find((s) => s.kind === 'tea');
  const teaParts = [];
  emitTea({
    spot: Object.freeze({ ...teaSpot, mirror: false }),
    wheel() {},
    box(paint, u, h, v, w, t, d, options) {
      teaParts.push({ paint, u, h, v, w, t, d, ...options });
    },
  });
  const lip = teaParts.find((p) => p.paint === 'jade' && p.h > 2);
  const strip = teaParts.find((p) => p.finish === 'strip');
  assert.ok(lip && strip);
  assert.ok(Math.abs(lip.h + lip.t / 2 - CLEARANCE_STANDARDS.STALL_SIGN_BOTTOM_MIN) < 1e-6);
  assert.ok(Math.abs(strip.h + strip.t / 2 - (lip.h - lip.t / 2)) < 1e-6);
});

test('2. main bus stop kit meets BUS_CANOPY_BOTTOM_MIN with grounded columns and sealed glass windbreak', () => {
  const kit = createBusStopKit({
    stop: { id: 'stop:clearance', name: '五一广场', x: 0, z: 0 },
    routes: [{ id: 'bus:1', lineRef: '1', to: '长沙站', colour: '#2e618c' }],
    groundAt: () => 0,
  });

  const canopy = kit.shelter.getObjectByName('shelter-canopy');
  const fascia = kit.shelter.getObjectByName('shelter-fascia');
  const soffit = kit.shelter.getObjectByName('shelter-soffit-strip');
  const colL = kit.shelter.getObjectByName('shelter-column-l');
  const colR = kit.shelter.getObjectByName('shelter-column-r');
  const glass = kit.shelter.getObjectByName('shelter-glass-back');
  const topRail = kit.shelter.getObjectByName('shelter-top-rail');
  const bottomRail = kit.shelter.getObjectByName('shelter-bottom-rail');

  assert.ok(canopy && fascia && soffit && colL && colR && glass && topRail && bottomRail);

  const canopyB = getBoxYBounds(canopy);
  const fasciaB = getBoxYBounds(fascia);
  const soffitB = getBoxYBounds(soffit);
  assert.ok(canopyB.minY >= CLEARANCE_STANDARDS.BUS_CANOPY_BOTTOM_MIN - 1e-6, `canopy bottom ${canopyB.minY} < 2.90`);
  assert.ok(fasciaB.minY >= CLEARANCE_STANDARDS.BUS_CANOPY_BOTTOM_MIN - 1e-6, `fascia bottom ${fasciaB.minY} < 2.90`);
  assert.ok(soffitB.minY >= CLEARANCE_STANDARDS.BUS_CANOPY_BOTTOM_MIN - 1e-6, `soffit bottom ${soffitB.minY} < 2.90`);

  // Columns stay flush with ground (0.0m) and reach canopy underside (2.95m)
  for (const col of [colL, colR]) {
    const cb = getBoxYBounds(col);
    assert.ok(Math.abs(cb.minY) < 1e-6, `${col.name}: bottom ${cb.minY} not grounded at 0`);
    assert.ok(Math.abs(cb.maxY - canopyB.minY) < 1e-6, `${col.name}: top ${cb.maxY} != canopy bottom ${canopyB.minY}`);
  }

  // Tempered glass top seats cleanly into top rail with zero floating gap
  const glassB = getBoxYBounds(glass);
  const topRailB = getBoxYBounds(topRail);
  const bottomRailB = getBoxYBounds(bottomRail);
  assert.ok(
    glassB.maxY >= topRailB.minY - 1e-6 && glassB.maxY <= topRailB.maxY + 1e-6,
    `glass top ${glassB.maxY} not seated in top rail [${topRailB.minY}, ${topRailB.maxY}]`
  );
  assert.ok(
    glassB.minY >= bottomRailB.minY - 1e-6 && glassB.minY <= bottomRailB.maxY + 1e-6,
    `glass bottom ${glassB.minY} not seated in bottom rail [${bottomRailB.minY}, ${bottomRailB.maxY}]`
  );

  kit.dispose();
});

test('3. municipal bus-shelter-standard specs (street-furniture & public-facility-details) meet BUS_CANOPY_BOTTOM_MIN', () => {
  const profileH = FURNITURE_PROFILES['bus-shelter-standard'].height;
  const variantH = FURNITURE_VARIANTS['bus-shelter-standard'].dimensions.height;
  const specH = PUBLIC_FACILITY_SPECS['bus-shelter'].dimensions.height;

  assert.equal(profileH, 3.09);
  assert.equal(variantH, 3.09);
  assert.equal(specH, 3.09);

  const parts = assemblePublicFacilityParts('bus-shelter');
  const canopyRoof = parts.find((p) => p.partLabel === 'canopy-roof');
  const rainGutter = parts.find((p) => p.partLabel === 'rain-gutter');
  assert.ok(canopyRoof && rainGutter);

  const roofBottom = canopyRoof.position[1] - canopyRoof.size[1] / 2;
  const gutterBottom = rainGutter.position[1] - rainGutter.size[1] / 2;
  assert.ok(
    roofBottom >= CLEARANCE_STANDARDS.BUS_CANOPY_BOTTOM_MIN - 1e-6,
    `municipal canopy-roof bottom ${roofBottom} < ${CLEARANCE_STANDARDS.BUS_CANOPY_BOTTOM_MIN}`
  );
  assert.ok(
    gutterBottom >= CLEARANCE_STANDARDS.BUS_CANOPY_BOTTOM_MIN - 1e-6,
    `municipal rain-gutter bottom ${gutterBottom} < ${CLEARANCE_STANDARDS.BUS_CANOPY_BOTTOM_MIN}`
  );
});

test('4. metro station name sign meets METRO_STATION_SIGN_BOTTOM_MIN by default', () => {
  const sign = buildStationNameSign({ stationName: '五一广场', lineId: 'line-1' });
  const meshes = sign.root.children.filter((c) => c.isMesh);
  assert.equal(meshes.length, 6, 'expected 2 poles + housing + stripe + 2 faces');

  // First 2 meshes are support poles: must be grounded at y=0
  for (const pole of meshes.slice(0, 2)) {
    const b = getBoxYBounds(pole);
    assert.ok(Math.abs(b.minY) < 1e-6, `station sign pole bottom ${b.minY} != 0`);
  }

  // Remaining 4 meshes are the suspended sign assembly: all must clear METRO_STATION_SIGN_BOTTOM_MIN
  for (const part of meshes.slice(2)) {
    const b = getBoxYBounds(part);
    assert.ok(
      b.minY >= CLEARANCE_STANDARDS.METRO_STATION_SIGN_BOTTOM_MIN - 1e-6,
      `metro sign part bottom ${b.minY.toFixed(4)}m < ${CLEARANCE_STANDARDS.METRO_STATION_SIGN_BOTTOM_MIN}m`
    );
  }

  sign.dispose();
});

test('5. venue interior door openings meet VENUE_DOOR_HEIGHT_MIN with aligned jambs, lintel, and exit sign', (t) => {
  assert.ok(VENUES.length > 0);
  for (const venue of VENUES) {
    const instance = createVenueInstance(THREE, { venueId: venue.id });
    t.after(instance.dispose);

    const door = instance.root.getObjectByName('exit-door');
    const lintel = instance.root.getObjectByName('exit-lintel');
    const exitSign = instance.root.getObjectByName('exit-sign-glow');
    const jambs = instance.root.children.filter((c) => c.name === 'door-jamb');

    assert.ok(door && lintel && exitSign && jambs.length === 2, `${venue.id}: missing door assembly parts`);

    const doorB = getBoxYBounds(door);
    assert.ok(Math.abs(doorB.minY) < 1e-6, `${venue.id}: exit-door bottom ${doorB.minY} != 0`);
    assert.ok(
      doorB.height >= CLEARANCE_STANDARDS.VENUE_DOOR_HEIGHT_MIN - 1e-6,
      `${venue.id}: exit-door height ${doorB.height} < ${CLEARANCE_STANDARDS.VENUE_DOOR_HEIGHT_MIN}`
    );

    for (const jamb of jambs) {
      const jb = getBoxYBounds(jamb);
      assert.ok(Math.abs(jb.minY) < 1e-6, `${venue.id}: door-jamb bottom ${jb.minY} != 0`);
      assert.ok(jb.maxY >= doorB.maxY - 1e-6, `${venue.id}: door-jamb top ${jb.maxY} < door top ${doorB.maxY}`);
    }

    const lintelB = getBoxYBounds(lintel);
    assert.ok(lintelB.height > 0, `${venue.id}: exit-lintel height must be > 0`);
    assert.ok(
      Math.abs(lintelB.minY - doorB.maxY) < 1e-6,
      `${venue.id}: exit-lintel bottom ${lintelB.minY} != door top ${doorB.maxY}`
    );

    const signB = getBoxYBounds(exitSign);
    assert.ok(
      signB.minY >= doorB.maxY - 1e-6,
      `${venue.id}: exit-sign-glow bottom ${signB.minY} overlaps door top ${doorB.maxY}`
    );
  }
});
