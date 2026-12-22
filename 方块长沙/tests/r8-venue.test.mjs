import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

import {
  YUEFANG_MILKTEA_DISPLAY_SPEC,
} from '../src/changsha-building-interiors.mjs';
import {
  createOsmBuildingVenueSpec,
  ensureChangshaBuildingInteriors,
  getVenue,
} from '../src/venue-registry.mjs';
await ensureChangshaBuildingInteriors();
import {
  createVenueInstance,
  createVenueTransitionController,
} from '../src/venue-runtime.mjs';
import {
  buildCounterDrinkDisplay,
  createInteriorSignageTexture,
  createSharedMaterialPool,
} from '../src/venue-interior-polish.mjs';
import {
  isYuefangTeaVenue,
  resolveTeaEntry,
} from '../src/r8-venue-entry.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENTRY_MODULE_PATH = path.resolve(__dirname, '../src/r8-venue-entry.mjs');
const RUNTIME_PATH = path.resolve(__dirname, '../src/venue-runtime.mjs');
const POLISH_PATH = path.resolve(__dirname, '../src/venue-interior-polish.mjs');

function createYuefangTeaSpec({
  id = 'osm-yuefang-id-mall-milktea',
  buildingName = '长沙悦方ID MALL · 茶饮铺',
  communityName = '五一商圈',
  footprintWidthM = 8.6,
  footprintDepthM = 7.2,
} = {}) {
  return createOsmBuildingVenueSpec({
    id,
    buildingName,
    communityName,
    archetypeId: 'shop-milktea-bar',
    footprintWidthM,
    footprintDepthM,
    floorNumber: 1,
    doorWorld: { x: 108.5, y: 12.0, z: -42.0, yaw: 0.25 },
  });
}

function outsideOf(door, lateral = 0.2, forward = 1.6) {
  const { x, z, yaw } = door;
  return {
    x: x + lateral * Math.cos(yaw) + forward * Math.sin(yaw),
    y: 12.0,
    z: z - lateral * Math.sin(yaw) + forward * Math.cos(yaw),
  };
}

function walkToward(controller, target, steps = 40) {
  for (let i = 0; i < steps; i++) {
    const pos = controller.position;
    const dx = target.x - pos.x;
    const dz = target.z - pos.z;
    const d = Math.hypot(dx, dz);
    if (d <= 0.05) break;
    const step = Math.min(0.22, d);
    controller.moveIndoor({ x: (dx / d) * step, z: (dz / d) * step });
  }
  return controller.position;
}

test('resolveTeaEntry strictly matches only Yuefang tea venues and returns null for ordinary venues', t => {
  const staticTea = getVenue('youlan-tea');
  const staticNoodles = getVenue('pozi-noodles');
  assert.equal(isYuefangTeaVenue(staticTea), false);
  assert.equal(resolveTeaEntry({ venue: staticTea, position: staticTea.interior.entrance }), null);
  assert.equal(resolveTeaEntry({ venue: staticNoodles, position: staticNoodles.interior.entrance }), null);

  const ordinaryOsmTea = createOsmBuildingVenueSpec({
    id: 'osm-wuyi-ordinary-tea',
    buildingName: '五一广场街边茶铺',
    communityName: '五一商圈',
    archetypeId: 'shop-milktea-bar',
    footprintWidthM: 8.6,
    footprintDepthM: 7.2,
    floorNumber: 1,
    doorWorld: { x: 40, y: 10, z: -20, yaw: 0 },
  });
  const ordinaryInst = createVenueInstance(THREE, { venue: ordinaryOsmTea });
  t.after(ordinaryInst.dispose);
  assert.equal(isYuefangTeaVenue(ordinaryOsmTea), false);
  assert.equal(resolveTeaEntry({ venue: ordinaryOsmTea, instance: ordinaryInst, position: ordinaryInst.entrance }), null);

  const yuefangOffice = createOsmBuildingVenueSpec({
    id: 'osm-yuefang-office-lobby',
    buildingName: '悦方写字楼大堂',
    communityName: '五一商圈',
    archetypeId: 'office-tower-lobby',
    footprintWidthM: 20,
    footprintDepthM: 14,
    floorNumber: 1,
    doorWorld: { x: 110, y: 12, z: -40, yaw: 0 },
  });
  assert.equal(isYuefangTeaVenue(yuefangOffice), false);
  assert.equal(resolveTeaEntry({ venue: yuefangOffice, position: yuefangOffice.interior.entrance }), null);

  assert.equal(resolveTeaEntry({}), null);
  assert.equal(resolveTeaEntry({ venue: null }), null);
});

test('Yuefang tea venue aligns counter showcase, clerk, signboard, and order/pickup stations without clipping walls', t => {
  const spec = createYuefangTeaSpec();
  const instance = createVenueInstance(THREE, { venue: spec });
  t.after(instance.dispose);

  assert.ok(instance.counterShowcase, 'expected counterShowcase metadata');
  assert.equal(instance.counterShowcase.isYuefang, true);

  const halfW = spec.interior.width / 2;
  const halfD = spec.interior.depth / 2;
  const orderRoom = spec.roomLayout.rooms.find(r => r.id === YUEFANG_MILKTEA_DISPLAY_SPEC.clerk.roomId);
  const posCounter = orderRoom.fixtures.find(f => f.kind === 'pos-menu-counter');
  assert.ok(orderRoom && posCounter);

  const expectedCounterX = Math.round((posCounter.x - halfW) * 1000) / 1000;
  const expectedCounterZ = Math.round((posCounter.z - halfD) * 1000) / 1000;
  assert.ok(Math.abs(instance.counterShowcase.counter.x - expectedCounterX) < 0.01);
  assert.ok(Math.abs(instance.counterShowcase.counter.z - expectedCounterZ) < 0.01);

  // Clerk must stand behind the counter inside the north wall (not clipped outside north wall).
  const clerk = instance.counterShowcase.clerk;
  assert.ok(clerk.z < instance.counterShowcase.counter.z, 'clerk should stand behind counter');
  assert.ok(clerk.z > -halfD + 0.25, `clerk clipped north wall: z=${clerk.z}, northWall=${-halfD}`);

  // Visual drink display & signboard frame exist and use detailed cup variants.
  const drinkDisplay = instance.root.getObjectByName('counter-drink-display');
  assert.ok(drinkDisplay);
  assert.ok(drinkDisplay.children.some(c => c.name === 'display-cup-sleeve-0'));
  assert.ok(drinkDisplay.children.some(c => c.name === 'display-cup-straw-0'));
  assert.ok(instance.root.getObjectByName('interior-signboard-frame'));

  // Service station must be aligned directly in front of the visual counter with standard 0.85m radius.
  const orderStation = instance.getStation('order');
  assert.ok(orderStation, 'Yuefang tea venue must expose an order station');
  assert.equal(orderStation.radius, 0.85, 'must not enlarge standard station radius');
  assert.ok(Math.abs(orderStation.position.x - instance.counterShowcase.counter.x) < 0.05);
  assert.ok(orderStation.position.z > instance.counterShowcase.counter.z + posCounter.depth / 2);
  assert.ok(Math.hypot(
    orderStation.position.x - instance.counterShowcase.counter.x,
    orderStation.position.z - instance.counterShowcase.counter.z,
  ) <= 1.2);

  // Station triggers from counter front, but NOT through the partition wall in tea-cream-bar.
  assert.equal(instance.findStation(orderStation.position)?.id, 'order');
  const behindPartitionWall = {
    x: orderRoom.bounds.x - halfW - 0.35,
    y: 0,
    z: orderStation.position.z,
  };
  assert.equal(instance.findStation(behindPartitionWall), null, 'must not trigger order station through a wall');

  // Strictly zero PointLight across the entire venue scene.
  let pointLights = 0;
  instance.scene.traverse(node => {
    if (node.isPointLight) pointLights++;
  });
  assert.equal(pointLights, 0);
});

test('resolveTeaEntry places Yuefang entry facing counter/clerk/menu, outside 1.4m exit guard, with collision-verified reachability', t => {
  for (const size of [
    { label: 'default', footprintWidthM: 8.6, footprintDepthM: 7.2 },
    { label: 'large', footprintWidthM: 12.0, footprintDepthM: 10.0 },
    { label: 'compact-min', footprintWidthM: 5.5, footprintDepthM: 5.5 },
  ]) {
    const spec = createYuefangTeaSpec(size);
    const instance = createVenueInstance(THREE, { venue: spec });
    t.after(instance.dispose);

    const entry = resolveTeaEntry({ venue: spec, instance, position: instance.entrance });
    assert.ok(entry, `${size.label}: expected valid tea entry`);
    assert.ok(Number.isFinite(entry.x) && Number.isFinite(entry.z));
    assert.ok(Number.isFinite(entry.yaw) && Number.isFinite(entry.pitch));

    const counter = instance.counterShowcase.counter;
    const clerk = instance.counterShowcase.clerk;

    // Must be in front of the counter (south / +z side), never behind the counter.
    assert.ok(entry.z > counter.z + counter.depth / 2, `${size.label}: entry must be in front of counter`);

    // Must be well inside exterior walls.
    const halfW = spec.interior.width / 2;
    const halfD = spec.interior.depth / 2;
    assert.ok(Math.abs(entry.x) < halfW - 0.32, `${size.label}: entry too close to side wall`);
    assert.ok(Math.abs(entry.z) < halfD - 0.32, `${size.label}: entry too close to front/back wall`);

    // Camera forward vector using world.mjs convention: forward = (sin(yaw), -cos(yaw)).
    const fwdX = Math.sin(entry.yaw);
    const fwdZ = -Math.cos(entry.yaw);
    const toCounterX = counter.x - entry.x;
    const toCounterZ = counter.z - entry.z;
    const toCounterLen = Math.hypot(toCounterX, toCounterZ);
    const dotCounter = (fwdX * toCounterX + fwdZ * toCounterZ) / toCounterLen;
    assert.ok(dotCounter > 0.9, `${size.label}: camera must face counter front (dot=${dotCounter.toFixed(3)})`);

    const toClerkX = clerk.x - entry.x;
    const toClerkZ = clerk.z - entry.z;
    const dotClerk = (fwdX * toClerkX + fwdZ * toClerkZ) / Math.hypot(toClerkX, toClerkZ);
    assert.ok(dotClerk > 0.85, `${size.label}: camera must frame clerk (dot=${dotClerk.toFixed(3)})`);

    // On default & large layouts, must avoid the <=1.4m exit focus grab zone.
    const exitDist = Math.hypot(entry.x - instance.entrance.x, entry.z - instance.entrance.z);
    if (size.label !== 'compact-min') {
      assert.ok(exitDist > 1.4, `${size.label}: entry must avoid <=1.4m exit focus grab (exitDist=${exitDist.toFixed(3)})`);
    }
  }
});

test('resolveTeaEntry safely falls back when space is heavily constrained and preserves entrance/exit capability', () => {
  const spec = createYuefangTeaSpec({ footprintWidthM: 5.5, footprintDepthM: 5.5 });
  const fakeInstance = {
    entrance: spec.interior.entrance,
    colliders: [
      // Wall blocking the entire middle of the store so only the entrance pocket is walkable.
      { id: 'blocker', x: 0, z: 0.8, halfX: 2.7, halfZ: 0.6, yaw: 0, cos: 1, sin: 0 },
    ],
    stations: [],
    resolveIndoorMove: (pos) => ({ ...pos }),
  };

  const entry = resolveTeaEntry({ venue: spec, instance: fakeInstance, position: fakeInstance.entrance });
  assert.ok(entry);
  assert.equal(entry.x, spec.interior.entrance.x);
  assert.equal(entry.z, spec.interior.entrance.z);
  assert.ok(Number.isFinite(entry.yaw) && Number.isFinite(entry.pitch));
});

test('end-to-end Yuefang indoor flow: enter, order token, leave counter invalidates token, pickup, exit and re-enter cleanly', t => {
  const spec = createYuefangTeaSpec();
  let now = 0;
  const controller = createVenueTransitionController({
    checkOutdoorSafe: pt => ({ ...pt, y: 12 }),
    now: () => now,
    resolvePortal: portalId => (portalId === spec.portalId ? spec : null),
  });
  t.after(controller.dispose);

  const entryOutdoor = outsideOf(spec.door);

  // First visit: enter -> walk to order -> issue token -> leave counter (token invalidates) -> pickup -> exit
  const ticket1 = controller.beginEnter({ portalId: spec.portalId, position: entryOutdoor, active: true });
  assert.ok(ticket1);
  const inst1 = createVenueInstance(THREE, { venue: spec });
  assert.ok(controller.completeEnter(ticket1, inst1, entryOutdoor));
  assert.equal(controller.state, 'inside');

  const orderStation = inst1.getStation('order');
  assert.ok(orderStation);

  // At entrance, cannot issue order token yet.
  assert.equal(controller.issueServiceToken('order'), null);

  // Walk straight through vestibule doorway into pickup-waiting, then around waiting bench to counter front.
  walkToward(controller, { x: inst1.entrance.x, z: 1.45 });
  walkToward(controller, { x: orderStation.position.x + 0.9, z: 1.45 });
  walkToward(controller, { x: orderStation.position.x + 0.9, z: 0.1 });
  walkToward(controller, { x: orderStation.position.x, z: 0.1 });
  walkToward(controller, orderStation.position);
  assert.equal(inst1.findStation(controller.position)?.id, 'order');

  const token1 = controller.issueServiceToken('order');
  assert.ok(token1);
  assert.equal(controller.validateServiceToken(token1), true);

  // Walk away from counter -> old token must immediately invalidate.
  walkToward(controller, { x: orderStation.position.x + 0.9, z: 0.1 });
  walkToward(controller, { x: orderStation.position.x + 0.9, z: 1.45 });
  assert.equal(controller.validateServiceToken(token1), false);

  // Visit pickup station if present.
  const pickupStation = inst1.getStation('pickup');
  if (pickupStation) {
    walkToward(controller, { x: pickupStation.position.x, z: 1.45 });
    walkToward(controller, pickupStation.position);
    assert.equal(inst1.findStation(controller.position)?.id, 'pickup');
    const pickupToken = controller.issueServiceToken('pickup');
    assert.ok(pickupToken);
    assert.equal(controller.validateServiceToken(pickupToken), true);
  }

  // Return to entrance and exit after cooldown.
  walkToward(controller, { x: inst1.entrance.x, z: 1.45 });
  walkToward(controller, inst1.entrance);
  now += 600;
  const landed = controller.exit({ active: true });
  assert.ok(landed);
  assert.equal(controller.state, 'outside');
  assert.equal(inst1.disposed, true);

  // Re-enter cleanly with a fresh instance.
  now += 600;
  const ticket2 = controller.beginEnter({ portalId: spec.portalId, position: entryOutdoor, active: true });
  assert.ok(ticket2);
  const inst2 = createVenueInstance(THREE, { venue: spec });
  assert.ok(controller.completeEnter(ticket2, inst2, entryOutdoor));
  assert.equal(controller.state, 'inside');
  assert.equal(controller.validateServiceToken(token1), false);
});

test('signage texture renders authentic 1:1 prices without duplicate currency symbols and cup display supports detailed sizes', () => {
  const drawnTexts = [];
  const prevDocument = globalThis.document;
  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      return {
        width: 0,
        height: 0,
        getContext() {
          return {
            fillStyle: '',
            strokeStyle: '',
            lineWidth: 0,
            font: '',
            textAlign: '',
            fillRect() {},
            strokeRect() {},
            fillText(text) { drawnTexts.push(String(text)); },
          };
        },
      };
    },
  };
  try {
    const mockThree = {
      CanvasTexture: class MockCanvasTexture {
        constructor(canvas) { this.canvas = canvas; this.needsUpdate = false; }
        dispose() {}
      },
    };
    const tex = createInteriorSignageTexture(mockThree, {
      title: YUEFANG_MILKTEA_DISPLAY_SPEC.signboard.title,
      subtitle: YUEFANG_MILKTEA_DISPLAY_SPEC.signboard.subtitle,
      items: [
        ...YUEFANG_MILKTEA_DISPLAY_SPEC.menuItems.slice(0, 3),
        { name: '鲜萃茶', price: '12元' },
      ],
    });
    assert.ok(tex);
    assert.ok(drawnTexts.includes('悦方茶饮铺'));
    assert.ok(drawnTexts.includes('¥16'));
    assert.ok(drawnTexts.includes('12元'));
    assert.equal(drawnTexts.some(txt => txt.includes('¥12元')), false, 'must not duplicate currency symbols');
    assert.ok(drawnTexts.some(txt => txt.includes('中杯') && txt.includes('大杯')));
  } finally {
    globalThis.document = prevDocument;
  }

  const pool = createSharedMaterialPool(THREE, { quality: 'high' });
  const detailedCups = buildCounterDrinkDisplay(THREE, pool, { count: 4, detailed: true });
  assert.ok(detailedCups);
  assert.equal(detailedCups.children.length, 16); // 4 * (cup + lid + sleeve + straw)
  assert.ok(detailedCups.userData.ownedGeometries.length === 4);
  for (const g of detailedCups.userData.ownedGeometries) g.dispose();
  pool.dispose();

  // Static zero PointLight guard across all WP-D touched source files.
  for (const filePath of [ENTRY_MODULE_PATH, RUNTIME_PATH, POLISH_PATH]) {
    const src = fs.readFileSync(filePath, 'utf8');
    assert.equal(/\bnew\s+.*PointLight\b/.test(src), false, `PointLight forbidden in ${path.basename(filePath)}`);
  }
});
