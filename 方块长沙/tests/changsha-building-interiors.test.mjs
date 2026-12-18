import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CHANGSHA_INTERIOR_ARCHETYPES,
  CHANGSHA_INTERIOR_PROVENANCE,
  DEFAULT_ARCHETYPE_ID,
  getChangshaInteriorArchetype,
  buildChangshaRoomLayout,
  verifyRoomLayoutConnectivity,
} from '../src/changsha-building-interiors.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_PATH = path.resolve(__dirname, '../src/changsha-building-interiors.mjs');

const EXPECTED_ARCHETYPE_IDS = [
  'changsha-old-walkup-2br',
  'changsha-modern-highrise-3br',
  'changsha-riverview-flat',
  'shop-milktea-bar',
  'shop-noodle-house',
  'shop-convenience-mart',
  'shop-street-barber',
  'office-tower-lobby',
];

function assertDeepFrozen(obj, label = 'root') {
  assert.equal(Object.isFrozen(obj), true, `${label} must be frozen`);
  for (const [key, val] of Object.entries(obj)) {
    if (val !== null && typeof val === 'object') {
      assertDeepFrozen(val, `${label}.${key}`);
    }
  }
}

function aabbsOverlap(a, b, eps = 1e-4) {
  return (
    a.x < b.x + b.width - eps &&
    a.x + a.width > b.x + eps &&
    a.z < b.z + b.depth - eps &&
    a.z + a.depth > b.z + eps
  );
}

function assertValidLayoutGeometry(layout, label) {
  const eps = 1e-3;
  assert.equal(layout.provenance, 'changsha-typology-blueprint', `${label}: honest provenance required`);
  assert.ok(layout.footprint.widthM > 0 && Number.isFinite(layout.footprint.widthM), `${label}: finite width`);
  assert.ok(layout.footprint.depthM > 0 && Number.isFinite(layout.footprint.depthM), `${label}: finite depth`);
  assert.ok(layout.rooms.length >= 4, `${label}: expected multiple rooms`);

  let areaSum = 0;
  for (const room of layout.rooms) {
    const { x, z, width, depth } = room.bounds;
    assert.ok(Number.isFinite(x) && Number.isFinite(z), `${label}/${room.id}: finite origin`);
    assert.ok(width > 0.3 && depth > 0.3, `${label}/${room.id}: positive room dimensions`);
    assert.ok(room.floorHeightM >= 2.2, `${label}/${room.id}: realistic ceiling height`);
    assert.ok(x >= -eps && z >= -eps, `${label}/${room.id}: inside min footprint bounds`);
    assert.ok(x + width <= layout.footprint.widthM + eps, `${label}/${room.id}: inside max X footprint`);
    assert.ok(z + depth <= layout.footprint.depthM + eps, `${label}/${room.id}: inside max Z footprint`);
    assert.ok(room.nameZh.length > 0 && room.nameEn.length > 0, `${label}/${room.id}: bilingual names`);
    assert.ok(room.fixtures.length >= 1, `${label}/${room.id}: has fixtures`);

    // Verify all fixtures stay inside their room AABB
    for (const fix of room.fixtures) {
      assert.ok(fix.width > 0 && fix.depth > 0 && fix.height > 0, `${label}/${room.id}/${fix.id}: positive fixture size`);
      assert.ok(fix.x - fix.width / 2 >= x - eps, `${label}/${room.id}/${fix.id}: fixture minX inside room`);
      assert.ok(fix.x + fix.width / 2 <= x + width + eps, `${label}/${room.id}/${fix.id}: fixture maxX inside room`);
      assert.ok(fix.z - fix.depth / 2 >= z - eps, `${label}/${room.id}/${fix.id}: fixture minZ inside room`);
      assert.ok(fix.z + fix.depth / 2 <= z + depth + eps, `${label}/${room.id}/${fix.id}: fixture maxZ inside room`);
    }

    areaSum += width * depth;
  }

  // Total room area must never exceed building footprint
  assert.ok(
    areaSum <= layout.footprint.areaM2 + 0.05,
    `${label}: total room area (${areaSum.toFixed(3)}) exceeds footprint (${layout.footprint.areaM2})`,
  );

  // Pairwise AABB zero-overlap check
  for (let i = 0; i < layout.rooms.length; i += 1) {
    for (let j = i + 1; j < layout.rooms.length; j += 1) {
      assert.equal(
        aabbsOverlap(layout.rooms[i].bounds, layout.rooms[j].bounds),
        false,
        `${label}: rooms ${layout.rooms[i].id} and ${layout.rooms[j].id} must not overlap`,
      );
    }
  }

  // Entry point on footprint perimeter and inside entry room
  const entryRoom = layout.rooms.find((r) => r.id === layout.entryPoint.roomId);
  assert.ok(entryRoom, `${label}: entryPoint room exists`);
  const onPerimeter =
    Math.abs(layout.entryPoint.x) <= eps ||
    Math.abs(layout.entryPoint.x - layout.footprint.widthM) <= eps ||
    Math.abs(layout.entryPoint.z) <= eps ||
    Math.abs(layout.entryPoint.z - layout.footprint.depthM) <= eps;
  assert.equal(onPerimeter, true, `${label}: entryPoint must lie on building perimeter`);

  // Exterior doorway exists on entryRoom
  assert.ok(
    entryRoom.doorways.some((d) => d.connectsTo === 'exterior'),
    `${label}: entry room must have an exterior doorway`,
  );

  // BFS connectivity across entire room graph
  const conn = verifyRoomLayoutConnectivity(layout);
  assert.equal(
    conn.allReachable,
    true,
    `${label}: all rooms must be BFS-reachable from entryPoint (unreachable: ${conn.unreachableRoomIds.join(', ')})`,
  );

  // All windows lie strictly on exterior footprint edges
  assert.ok(layout.windows.length >= 1, `${label}: must have at least one exterior window`);
  for (const win of layout.windows) {
    const winOnPerimeter =
      (win.edge === 'north' && Math.abs(win.z) <= eps) ||
      (win.edge === 'south' && Math.abs(win.z - layout.footprint.depthM) <= eps) ||
      (win.edge === 'west' && Math.abs(win.x) <= eps) ||
      (win.edge === 'east' && Math.abs(win.x - layout.footprint.widthM) <= eps);
    assert.equal(winOnPerimeter, true, `${label}/${win.id}: window must lie on exterior perimeter`);
    assert.ok(win.widthM > 0 && win.heightM > 0, `${label}/${win.id}: positive window dimensions`);
  }
}

test('CHANGSHA_INTERIOR_ARCHETYPES exposes all 8 Changsha archetypes and is deeply frozen', () => {
  const keys = Object.keys(CHANGSHA_INTERIOR_ARCHETYPES);
  assert.deepEqual(keys, EXPECTED_ARCHETYPE_IDS);
  assertDeepFrozen(CHANGSHA_INTERIOR_ARCHETYPES, 'CHANGSHA_INTERIOR_ARCHETYPES');
  assert.equal(CHANGSHA_INTERIOR_PROVENANCE, 'changsha-typology-blueprint');

  for (const id of EXPECTED_ARCHETYPE_IDS) {
    const arch = getChangshaInteriorArchetype(id);
    assert.ok(arch, `lookup failed for ${id}`);
    assert.equal(arch.provenance, 'changsha-typology-blueprint');
    assert.ok(arch.nameZh.length > 0 && arch.nameEn.length > 0);
    assert.ok(arch.typicalFloors.min >= 1 && arch.typicalFloors.max >= arch.typicalFloors.min);
  }
  assert.equal(getChangshaInteriorArchetype('non-existent'), null);
  assert.equal(getChangshaInteriorArchetype(null), null);
});

test('all 8 archetypes build valid, non-overlapping, BFS-connected layouts across default, min, and max footprints', () => {
  for (const id of EXPECTED_ARCHETYPE_IDS) {
    const arch = CHANGSHA_INTERIOR_ARCHETYPES[id];
    const sizes = [
      { label: `${id}:default`, w: arch.recommendedFootprintM.defaultWidth, d: arch.recommendedFootprintM.defaultDepth },
      { label: `${id}:min`, w: arch.recommendedFootprintM.minWidth, d: arch.recommendedFootprintM.minDepth },
      { label: `${id}:max`, w: arch.recommendedFootprintM.maxWidth, d: arch.recommendedFootprintM.maxDepth },
    ];

    for (const s of sizes) {
      const layout = buildChangshaRoomLayout({
        archetypeId: id,
        footprintWidthM: s.w,
        footprintDepthM: s.d,
        floorNumber: arch.typicalFloors.defaultFloor,
        buildingName: '长沙样板楼',
        communityName: '五一生活圈',
      });
      assert.equal(layout.archetypeId, id);
      assert.equal(layout.buildingName, '长沙样板楼');
      assert.equal(layout.communityName, '五一生活圈');
      assertValidLayoutGeometry(layout, s.label);
    }
  }
});

test('each archetype includes its signature Changsha rooms and fixtures', () => {
  const walkup = buildChangshaRoomLayout({ archetypeId: 'changsha-old-walkup-2br' });
  assert.deepEqual(
    walkup.rooms.map((r) => r.id).sort(),
    ['bathroom', 'entry-hall', 'kitchen', 'living-dining', 'master-bedroom', 'secondary-bedroom', 'south-balcony'],
  );

  const highrise = buildChangshaRoomLayout({ archetypeId: 'changsha-modern-highrise-3br' });
  assert.ok(highrise.rooms.some((r) => r.id === 'foyer'));
  assert.ok(highrise.rooms.some((r) => r.id === 'riverview-balcony'));
  assert.ok(highrise.rooms.some((r) => r.id === 'u-kitchen'));
  assert.ok(highrise.rooms.some((r) => r.id === 'public-bath'));
  assert.ok(highrise.rooms.some((r) => r.id === 'master-bath'));
  assert.ok(highrise.rooms.some((r) => r.id === 'study'));

  const flat = buildChangshaRoomLayout({ archetypeId: 'changsha-riverview-flat' });
  assert.ok(flat.rooms.some((r) => r.id === 'chinese-kitchen'));
  assert.ok(flat.rooms.some((r) => r.id === 'western-kitchen'));
  assert.ok(flat.rooms.some((r) => r.id === 'wide-living-dining'));
  assert.ok(flat.rooms.some((r) => r.id === 'panoramic-balcony'));
  assert.ok(flat.rooms.some((r) => r.id === 'master-suite'));

  const milktea = buildChangshaRoomLayout({ archetypeId: 'shop-milktea-bar' });
  assert.deepEqual(
    milktea.rooms.map((r) => r.id).sort(),
    ['glass-vestibule', 'order-counter', 'pickup-waiting', 'tea-cream-bar', 'window-high-seats'],
  );

  const noodle = buildChangshaRoomLayout({ archetypeId: 'shop-noodle-house' });
  assert.deepEqual(
    noodle.rooms.map((r) => r.id).sort(),
    ['dining-hall', 'gaifan-pass', 'noodle-boiler', 'pickles-bar', 'prep-kitchen'],
  );

  const mart = buildChangshaRoomLayout({ archetypeId: 'shop-convenience-mart' });
  assert.deepEqual(
    mart.rooms.map((r) => r.id).sort(),
    ['back-storage', 'checkout-counter', 'cooler-wall', 'hot-food-bar', 'shelf-aisles'],
  );

  const barber = buildChangshaRoomLayout({ archetypeId: 'shop-street-barber' });
  assert.deepEqual(
    barber.rooms.map((r) => r.id).sort(),
    ['cutting-stations', 'sterilizer-alcove', 'waiting-lounge', 'wash-bed-zone'],
  );

  const lobby = buildChangshaRoomLayout({ archetypeId: 'office-tower-lobby' });
  assert.deepEqual(
    lobby.rooms.map((r) => r.id).sort(),
    ['atrium-foyer', 'elevator-core', 'lobby-coffee-corner', 'reception-desk', 'turnstile-lanes'],
  );
  assert.ok(lobby.rooms.find((r) => r.id === 'atrium-foyer').floorHeightM >= 6.0);
});

test('buildChangshaRoomLayout safely clamps extreme, negative, zero, NaN, and unknown inputs', () => {
  const emptyCall = buildChangshaRoomLayout();
  assert.equal(emptyCall.archetypeId, DEFAULT_ARCHETYPE_ID);
  assertValidLayoutGeometry(emptyCall, 'empty-call');

  for (const badOptions of [null, undefined, 'invalid', 123, false]) {
    const safeLayout = buildChangshaRoomLayout(badOptions);
    assert.equal(safeLayout.archetypeId, DEFAULT_ARCHETYPE_ID);
    assertValidLayoutGeometry(safeLayout, `non-object-${String(badOptions)}`);
  }

  const dirtyCases = [
    { archetypeId: 'unknown-archetype', footprintWidthM: NaN, footprintDepthM: NaN, floorNumber: NaN },
    { archetypeId: 'shop-noodle-house', footprintWidthM: -20, footprintDepthM: 0, floorNumber: -3 },
    { archetypeId: 'office-tower-lobby', footprintWidthM: Infinity, footprintDepthM: -Infinity, floorNumber: 999 },
    { archetypeId: 'changsha-riverview-flat', footprintWidthM: 0.001, footprintDepthM: 0.001, floorNumber: 0 },
    { archetypeId: 'shop-milktea-bar', footprintWidthM: 5000, footprintDepthM: 5000, floorNumber: 'invalid' },
    { archetypeId: 'changsha-modern-highrise-3br', footprintWidthM: null, footprintDepthM: undefined, floorNumber: 18 },
  ];

  for (let i = 0; i < dirtyCases.length; i += 1) {
    const layout = buildChangshaRoomLayout(dirtyCases[i]);
    assertValidLayoutGeometry(layout, `dirty-${i}`);
    assert.ok(layout.floorNumber >= 1 && layout.floorNumber <= 99);
  }
});

test('honest engineering contract & product redlines: zero PointLight, zero rAF, no forged GPS, no tourist/tutorial copy', () => {
  const source = fs.readFileSync(SOURCE_PATH, 'utf8');
  assert.equal(/\bPointLight\b/.test(source), false, 'must not contain PointLight');
  assert.equal(/\brequestAnimationFrame\b/.test(source), false, 'must not contain requestAnimationFrame');
  assert.equal(/\b(latitude|longitude|gpsCoords)\b/i.test(source), false, 'must not forge GPS coordinates');

  const bannedCopy = ['打卡', '明信片', '印章', '导览', '新手教程', '每日签到', '体力'];
  for (const term of bannedCopy) {
    assert.equal(source.includes(term), false, `must not contain banned product-redline term: ${term}`);
  }
});
