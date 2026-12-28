import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { makeBlockPerson } from '../src/character.mjs';
import { applyCharacterV2Decorations, normalizeCharacterIdentityV2 } from '../src/character-creator-v2.mjs';
import { indoorFraming, indoorSightScore } from '../src/world.mjs';

import {
  CHANGSHA_INTERIOR_ARCHETYPES,
  CHANGSHA_INTERIOR_PROVENANCE,
} from '../src/changsha-building-interiors.mjs';
import {
  createOsmBuildingVenueSpec,
  ensureChangshaBuildingInteriors,
  VENUES,
  VENUE_REGISTRY,
  getVenue,
} from '../src/venue-registry.mjs';
await ensureChangshaBuildingInteriors();
import {
  createVenueInstance,
  createVenueTransitionController,
} from '../src/venue-runtime.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ALL_ARCHETYPE_IDS = Object.keys(CHANGSHA_INTERIOR_ARCHETYPES);

function outsideOf(door, lateral = 0.25, forward = 1.6) {
  const { x, z, yaw } = door;
  return {
    x: x + lateral * Math.cos(yaw) + forward * Math.sin(yaw),
    y: 12,
    z: z - lateral * Math.sin(yaw) + forward * Math.cos(yaw),
  };
}

test('all 10 Changsha archetypes build 3D multi-room interiors with distinct floors, passable doorways, zero PointLight, and clean dispose', t => {
  assert.equal(ALL_ARCHETYPE_IDS.length, 10);

  for (const [index, archetypeId] of ALL_ARCHETYPE_IDS.entries()) {
    const archetype = CHANGSHA_INTERIOR_ARCHETYPES[archetypeId];
    const doorWorld = {
      x: 120 + index * 35,
      y: 14.5,
      z: -80 + index * 22,
      yaw: (index * Math.PI) / 4,
    };

    const spec = createOsmBuildingVenueSpec({
      id: `osm-building-${archetypeId}`,
      buildingName: `测试楼栋-${archetype.nameZh}`,
      communityName: '芙蓉区示例小区',
      archetypeId,
      footprintWidthM: archetype.recommendedFootprintM.defaultWidth,
      footprintDepthM: archetype.recommendedFootprintM.defaultDepth,
      floorNumber: archetype.typicalFloors.defaultFloor,
      doorWorld,
    });

    // 1. Spec contract & honest provenance
    assert.equal(spec.id, `osm-building-${archetypeId}`);
    assert.equal(spec.provenance, CHANGSHA_INTERIOR_PROVENANCE);
    assert.equal(spec.provenance, 'changsha-typology-blueprint');
    assert.equal(spec.archetypeId, archetypeId);
    assert.equal(spec.portalId, `venue:osm-building-${archetypeId}`);
    assert.deepEqual(spec.doorWorld, doorWorld);
    assert.equal(spec.door.x, doorWorld.x);
    assert.equal(spec.door.z, doorWorld.z);
    assert.equal(spec.door.yaw, doorWorld.yaw);
    assert.ok(spec.roomLayout);
    assert.equal(spec.roomLayout.rooms.length, archetype.rooms.length);
    assert.ok(spec.outdoorReturnPoints.length >= 3);

    // 2. Build 3D scene via venue-runtime
    const instance = createVenueInstance(THREE, { venue: spec });
    t.after(instance.dispose);

    assert.ok(instance.scene.isScene);
    assert.equal(instance.root.parent, instance.scene);
    assert.equal(instance.venueId, spec.id);
    assert.equal(instance.roomLayout, spec.roomLayout);

    // Track owned geometries & materials for leak-free disposal check
    const geometries = new Set();
    const materials = new Set();
    let pointLights = 0;
    let ambientOrHemiLights = 0;

    instance.scene.traverse(node => {
      assert.equal(node.userData.renderDomain, 'mutable-slot', `${archetypeId}: ${node.name}`);
      if (node.isPointLight) pointLights++;
      if (node.isHemisphereLight || node.isAmbientLight) ambientOrHemiLights++;
      if (node.geometry) geometries.add(node.geometry);
      for (const mat of [node.material].flat()) {
        if (mat) materials.add(mat);
      }
    });

    assert.equal(pointLights, 0, `${archetypeId}: must have strictly 0 PointLight`);
    assert.ok(ambientOrHemiLights >= 1, `${archetypeId}: must have soft ambient/hemisphere lighting`);

    // 3. Per-room floors, light strips, and fixtures exist
    const floorColors = new Set();
    for (const room of spec.roomLayout.rooms) {
      const floorMesh = instance.root.getObjectByName(`room-floor-${room.id}`);
      assert.ok(floorMesh, `${archetypeId}: missing floor mesh for ${room.id}`);
      floorColors.add(floorMesh.material.color.getHex());

      const lightStrip = instance.root.getObjectByName(`room-light-strip-${room.id}`);
      assert.ok(lightStrip, `${archetypeId}: missing emissive light strip for ${room.id}`);

      for (const fixture of room.fixtures) {
        const fixtureMesh = instance.root.getObjectByName(`fixture-${fixture.id}`);
        assert.ok(fixtureMesh, `${archetypeId}: missing fixture mesh ${fixture.id}`);
      }
    }
    assert.ok(floorColors.size >= 2, `${archetypeId}: expected differentiated room floor colors`);

    // 4. Exterior wall collision keeps player inside footprint
    const halfW = spec.interior.width / 2;
    const halfD = spec.interior.depth / 2;
    const pushedEast = instance.resolveIndoorMove(instance.entrance, { x: 40, z: 0 }, 0.32);
    assert.ok(pushedEast.x < halfW, `${archetypeId}: east exterior wall must block player`);
    const pushedWest = instance.resolveIndoorMove(instance.entrance, { x: -40, z: 0 }, 0.32);
    assert.ok(pushedWest.x > -halfW, `${archetypeId}: west exterior wall must block player`);
    const pushedNorth = instance.resolveIndoorMove(instance.entrance, { x: 0, z: -40 }, 0.32);
    assert.ok(pushedNorth.z > -halfD, `${archetypeId}: north exterior wall must block player`);
    const pushedSouth = instance.resolveIndoorMove(instance.entrance, { x: 0, z: 40 }, 0.32);
    assert.ok(pushedSouth.z < halfD, `${archetypeId}: south exterior wall must block player`);

    // 5. Interior doorway passage test: player can walk straight across a room-to-room doorway
    const entryRoom = spec.roomLayout.rooms.find(r => r.id === spec.roomLayout.entryPoint.roomId);
    const interiorDoor = entryRoom.doorways.find(d => d.connectsTo !== 'exterior');
    assert.ok(interiorDoor, `${archetypeId}: entry room must have an interior doorway`);

    const doorLocalX = interiorDoor.x - halfW;
    const doorLocalZ = interiorDoor.z - halfD;
    const step = 0.5;
    let startPos;
    let moveDelta;
    if (interiorDoor.axis === 'x') {
      const sign = interiorDoor.edge === 'south' ? 1 : -1;
      startPos = { x: doorLocalX, y: 0, z: doorLocalZ - sign * step };
      moveDelta = { x: 0, z: sign * step * 2 };
    } else {
      const sign = interiorDoor.edge === 'east' ? 1 : -1;
      startPos = { x: doorLocalX - sign * step, y: 0, z: doorLocalZ };
      moveDelta = { x: sign * step * 2, z: 0 };
    }
    const crossed = instance.resolveIndoorMove(startPos, moveDelta, 0.32);
    if (interiorDoor.axis === 'x') {
      const sign = interiorDoor.edge === 'south' ? 1 : -1;
      assert.ok(
        (crossed.z - doorLocalZ) * sign > 0.2,
        `${archetypeId}: player should pass through doorway ${interiorDoor.id} (start=${startPos.z}, door=${doorLocalZ}, end=${crossed.z})`,
      );
    } else {
      const sign = interiorDoor.edge === 'east' ? 1 : -1;
      assert.ok(
        (crossed.x - doorLocalX) * sign > 0.2,
        `${archetypeId}: player should pass through doorway ${interiorDoor.id} (start=${startPos.x}, door=${doorLocalX}, end=${crossed.x})`,
      );
    }

    // 6. Clean disposal releases every geometry & material exactly once
    let disposedCount = 0;
    const totalResources = geometries.size + materials.size;
    for (const res of [...geometries, ...materials]) {
      res.addEventListener('dispose', () => { disposedCount++; });
    }
    instance.dispose();
    instance.dispose(); // idempotent
    assert.equal(instance.disposed, true);
    assert.equal(disposedCount, totalResources, `${archetypeId}: all geometries & materials must dispose once`);
    assert.equal(instance.scene.children.length, 0);
    assert.equal(instance.root.children.length, 0);
  }
});

test('transition controller enters and exits dynamic OSM building venues cleanly', t => {
  const spec = createOsmBuildingVenueSpec({
    id: 'osm-wuyi-milktea-01',
    buildingName: '五一广场茶饮铺',
    communityName: '五一商圈',
    archetypeId: 'shop-milktea-bar',
    footprintWidthM: 9.2,
    footprintDepthM: 7.6,
    floorNumber: 1,
    doorWorld: { x: 42, y: 10, z: -18, yaw: 0.35 },
  });

  let now = 0;
  const controller = createVenueTransitionController({
    checkOutdoorSafe: point => ({ ...point, y: 10 }),
    now: () => now,
    resolvePortal: portalId => (portalId === spec.portalId ? spec : null),
  });
  t.after(controller.dispose);

  const entryPos = outsideOf(spec.door);
  const ticket = controller.beginEnter({ portalId: spec.portalId, position: entryPos, active: true });
  assert.ok(ticket);
  assert.equal(ticket.venueId, spec.id);

  const instance = createVenueInstance(THREE, { venue: spec });
  const spawned = controller.completeEnter(ticket, instance, entryPos);
  assert.deepEqual(spawned, instance.entrance);
  assert.equal(controller.state, 'inside');

  // Update & move inside without clerk errors
  controller.update(0.05);
  const moved = controller.moveIndoor({ x: 0.2, z: -0.2 });
  assert.ok(moved);
  controller.moveIndoor({ x: instance.entrance.x - moved.x, z: instance.entrance.z - moved.z });

  now += 600;
  const returned = controller.exit({ active: true });
  assert.ok(returned);
  assert.equal(controller.state, 'outside');
  assert.equal(instance.disposed, true);
});

test('static guard: venue-registry and venue-runtime have zero requestAnimationFrame and preserve legacy VENUES', () => {
  const registrySrc = fs.readFileSync(path.resolve(__dirname, '../src/venue-registry.mjs'), 'utf8');
  const runtimeSrc = fs.readFileSync(path.resolve(__dirname, '../src/venue-runtime.mjs'), 'utf8');

  assert.equal(/\brequestAnimationFrame\b/.test(registrySrc), false, 'venue-registry must not use rAF');
  assert.equal(/\brequestAnimationFrame\b/.test(runtimeSrc), false, 'venue-runtime must not use rAF');
  assert.equal(VENUES.length, 7);
  assert.equal(Object.keys(VENUE_REGISTRY).length, 7);
  assert.equal(getVenue('youlan-tea')?.id, 'youlan-tea');
});

function hall(t, width, buildingName = '', shop = 'mall', playerAppearance) {
  const venue = createOsmBuildingVenueSpec({
    buildingName, tags: { shop }, footprintWidthM: width, footprintDepthM: 64,
    archetypeId: 'commercial-public-entry',
  });
  const instance = createVenueInstance(THREE, { venue, playerAppearance });
  t.after(instance.dispose);
  return instance;
}

test('commercial zones share an open floor, solid columns and a glazed threshold without local lights', t => {
  const inst = hall(t, 54.7);
  const names = new Set();
  inst.scene.traverse(node => {
    assert.ok(!node.isPointLight);
    names.add(node.name);
  });
  for (const name of ['column-plinth', 'column-capital', 'coffer-light', 'slab-joint',
    'aisle-inlay', 'curtain-glass', 'portal-jamb', 'grille-slat', 'bench-leg',
    'foliage', 'directory-face', 'desk-reveal']) assert.ok(names.has(name), name);
  assert.ok(inst.root.getObjectByName('exit-door').material.transparent);
  assert.ok(inst.colliders.some(c => c.id === 'grid-column'));
  assert.ok(!inst.colliders.some(c => c.id.startsWith('partition-wall')));
  const end = inst.resolveIndoorMove(inst.entrance, { x: 0, z: -45 }, 0.32);
  assert.ok(end.z < -10);
  const narrow = hall(t, 10);
  assert.ok(narrow.resolveIndoorMove(narrow.entrance, { x: 0, z: -45 }, 0.32).z < -10);
  const shop = hall(t, 18, '', 'convenience');
  assert.ok(!shop.roomLayout.openHall);
  assert.ok(shop.colliders.some(c => c.id.startsWith('partition-wall')));
});

test('bay sizing and finishes respond to footprint and format, independent of store names', t => {
  const describe = inst => [inst.roomLayout.openHall.bayWidth,
    inst.root.getObjectByName('column-plinth').material.color.getHex()];
  const first = describe(hall(t, 54.7, 'A'));
  assert.deepEqual(first, describe(hall(t, 54.7, 'B')));
  assert.notEqual(first[0], describe(hall(t, 56))[0]);
  assert.notEqual(first[1], describe(hall(t, 54.7, 'A', 'department_store'))[1]);
  for (const file of ['venue-runtime', 'changsha-building-interiors']) {
    const source = fs.readFileSync(new URL('../src/' + file + '.mjs', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\u6625\u5929\u767e\u8d27|\u5e73\u548c\u5802|chuntian|heiwado/i);
  }
});

test('portrait framing shows the upper hall and adapts to ceiling and rear obstruction', () => {
  const mobile = indoorFraming(5.4, 390 / 844);
  const wide = indoorFraming(5.4, 1280 / 720);
  assert.ok(mobile.boom > wide.boom && mobile.eye > wide.eye && mobile.tilt < wide.tilt);
  assert.ok(wide.boom > indoorFraming(3, 1280 / 720).boom);
  assert.equal(indoorFraming(5.4, 0.5, 1.1).boom, 1.1);
  const project = y => Math.tan(Math.atan2(y - mobile.eye, mobile.boom) + mobile.tilt);
  const fraction = (project(1.76) - project(0)) / (2 * Math.tan(65 * Math.PI / 360));
  assert.ok(fraction >= 0.3 && fraction <= 0.4);
});

test('entry score penalizes a near wall, narrow opening, rear obstruction and shoulder clipping', () => {
  const score = (front = 24, sides = 12, back = 4, shoulder = 4) =>
    indoorSightScore(0, 0, (yaw, max, pad) => pad ? shoulder : yaw === Math.PI ? back : yaw ? sides : front);
  for (const limited of [score(1), score(24, 1), score(24, 12, 0.5), score(24, 12, 4, 1)])
    assert.ok(limited < score());
});

test('indoor V2 meshes match outdoor body, hair, accessories and custom dyes', t => {
  const look = normalizeCharacterIdentityV2({ hairStyle: 10, backpack: 1,
    customColors: { shirt: '#22AAFF', skin: '#FFAABB', hair: '#331122' } });
  const indoor = hall(t, 56, '', 'mall', look);
  const outdoor = makeBlockPerson({ playerAppearance: look, appearance: { bag: 0 } });
  const decorations = applyCharacterV2Decorations(outdoor.root, look);
  t.after(() => decorations.dispose());
  function fingerprint(root) {
    const meshes = [];
    root.traverse(node => {
      if (node.isMesh) meshes.push([node.name, node.material.color?.getHex(), node.scale.toArray(),
        node.position.toArray(), node.geometry.attributes.position.count]);
    });
    return meshes;
  }
  const actual = fingerprint(indoor.playerAvatar);
  assert.ok(actual.some(([, color]) => color === 0x22aaff));
  assert.deepEqual(actual, fingerprint(outdoor.root));
});
