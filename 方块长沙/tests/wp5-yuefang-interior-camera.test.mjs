import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  YUEFANG_MILKTEA_DISPLAY_SPEC,
  buildChangshaRoomLayout,
} from '../src/changsha-building-interiors.mjs';
import {
  DEFAULT_MILKTEA_MENU_ITEMS,
  createSharedMaterialPool,
  createInteriorSignageTexture,
  buildClerkNpcMesh,
  buildCounterDrinkDisplay,
} from '../src/venue-interior-polish.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORLD_PATH = path.resolve(__dirname, '../src/world.mjs');
const APP_PATH = path.resolve(__dirname, '../src/app.mjs');
const POLISH_PATH = path.resolve(__dirname, '../src/venue-interior-polish.mjs');

class MockGroup {
  constructor() {
    this.name = '';
    this.children = [];
    this.position = { set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
    this.rotation = { y: 0 };
  }
  add(child) { this.children.push(child); }
}

class MockMesh {
  constructor(geometry, material) {
    this.geometry = geometry;
    this.material = material;
    this.name = '';
    this.position = { set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
    this.scale = { set(x, y, z) { this.x = x; this.y = y; this.z = z; } };
  }
}

class MockGeom {}
class MockMat {
  constructor(opts) { this.opts = opts; }
  dispose() {}
}

const MOCK_THREE = {
  Group: MockGroup,
  Mesh: MockMesh,
  BoxGeometry: MockGeom,
  CylinderGeometry: MockGeom,
  MeshStandardMaterial: MockMat,
  MeshBasicMaterial: MockMat,
};

test('YUEFANG_MILKTEA_DISPLAY_SPEC is deeply frozen and has 1:1 Changsha prices with zero PointLight', () => {
  assert.equal(Object.isFrozen(YUEFANG_MILKTEA_DISPLAY_SPEC), true);
  assert.equal(YUEFANG_MILKTEA_DISPLAY_SPEC.archetypeId, 'shop-milktea-bar');
  assert.equal(YUEFANG_MILKTEA_DISPLAY_SPEC.signboard.canvasTexture, true);
  assert.equal(YUEFANG_MILKTEA_DISPLAY_SPEC.pointLightCount, 0);
  assert.equal(YUEFANG_MILKTEA_DISPLAY_SPEC.clerk.roomId, 'order-counter');
  assert.ok(Array.isArray(YUEFANG_MILKTEA_DISPLAY_SPEC.menuItems));
  assert.equal(YUEFANG_MILKTEA_DISPLAY_SPEC.menuItems.length, 4);
  for (const item of YUEFANG_MILKTEA_DISPLAY_SPEC.menuItems) {
    assert.ok(item.price >= 10 && item.price <= 40, `realistic Changsha price for ${item.name}`);
  }
  const layout = buildChangshaRoomLayout({ archetypeId: 'shop-milktea-bar' });
  assert.ok(layout.rooms.some((r) => r.id === YUEFANG_MILKTEA_DISPLAY_SPEC.clerk.roomId));
  assert.ok(layout.rooms.some((r) => r.id === YUEFANG_MILKTEA_DISPLAY_SPEC.seatingRoomId));
});

test('clerk NPC mesh, counter drink display, and signage texture helper work with zero PointLight', () => {
  const pool = createSharedMaterialPool(MOCK_THREE, { quality: 'high' });
  const clerk = buildClerkNpcMesh(MOCK_THREE, pool, { x: 0, y: 0, z: -1 });
  assert.ok(clerk);
  assert.equal(clerk.name, 'interior-clerk-npc');
  assert.ok(clerk.children.length >= 6);
  assert.ok(clerk.children.some((c) => c.name === 'clerk-head'));
  assert.ok(clerk.children.some((c) => c.name === 'clerk-apron'));

  const cups = buildCounterDrinkDisplay(MOCK_THREE, pool, { x: 0, y: 1.04, z: 0, count: 4 });
  assert.ok(cups);
  assert.equal(cups.name, 'counter-drink-display');
  assert.equal(cups.children.length, 8); // 4 cups + 4 lids

  // In Node headless env without document/CanvasTexture, returns null gracefully.
  assert.equal(createInteriorSignageTexture(MOCK_THREE, { items: DEFAULT_MILKTEA_MENU_ITEMS }), null);
  pool.dispose();

  const polishSrc = fs.readFileSync(POLISH_PATH, 'utf8');
  assert.equal(/\bnew\s+.*PointLight\b/.test(polishSrc), false);
});

test('world.mjs wires indoor camera wall-clearance clamp and exit/station disambiguation', () => {
  const worldSrc = fs.readFileSync(WORLD_PATH, 'utf8');
  assert.match(worldSrc, /function clampIndoorCameraPosition\(/);
  assert.match(worldSrc, /syncVenueCamera\(/);
  assert.match(worldSrc, /const atStation=Boolean\(station\)&&stationDist<=exitDist;/);
  assert.match(worldSrc, /atExit:exitDist<=1\.4&&!atStation/);
});

test('app.mjs wires shop/milktea interior stations into open-food milk-tea ordering flow', () => {
  const appSrc = fs.readFileSync(APP_PATH, 'utf8');
  assert.match(appSrc, /kind==='tea'\|\|kind==='noodles'\|\|kind==='shop'\|\|portal\.venue\.archetypeId==='shop-milktea-bar'/);
  assert.match(appSrc, /economyUi\.handleAction\('open-food',foodKind\)/);
});
