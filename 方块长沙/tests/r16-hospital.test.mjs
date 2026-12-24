import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  isMedicalBuilding,
  ensureChangshaBuildingInteriors,
  createOsmBuildingVenueSpec,
} from '../src/venue-registry.mjs';
import {
  HOSPITAL_LOBBY_DIRECTORY_SPEC,
  OFFICE_LOBBY_DIRECTORY_SPEC,
  verifyRoomLayoutConnectivity,
} from '../src/changsha-building-interiors.mjs';
import { createVenueInstance } from '../src/venue-runtime.mjs';

test('isMedicalBuilding accurately classifies hospitals/clinics and rejects near-name negatives', () => {
  // Positive medical names
  assert.equal(isMedicalBuilding({ name: '长沙口腔医院' }), true);
  assert.equal(isMedicalBuilding({ name: '中南大学湘雅医院' }), true);
  assert.equal(isMedicalBuilding({ name: '岳麓区社区卫生服务中心' }), true);
  assert.equal(isMedicalBuilding({ name: '天心区第一诊所' }), true);
  assert.equal(isMedicalBuilding({ name: '湖南省妇幼保健院' }), true);
  assert.equal(isMedicalBuilding({ name: '省中医院门诊部' }), true);

  // Positive OSM tags even with generic/empty names
  assert.equal(isMedicalBuilding({ building: 'hospital', name: '' }), true);
  assert.equal(isMedicalBuilding({ amenity: 'hospital', name: '1号楼' }), true);
  assert.equal(isMedicalBuilding({ amenity: 'clinic', name: '社区点' }), true);
  assert.equal(isMedicalBuilding({ building: 'clinic' }), true);

  // Negative near-names (roads, adjacent shops, apartments, offices)
  assert.equal(isMedicalBuilding({ name: '医院路' }), false);
  assert.equal(isMedicalBuilding({ name: '医院旁便利店' }), false);
  assert.equal(isMedicalBuilding({ name: '医院对面奶茶店' }), false);
  assert.equal(isMedicalBuilding({ name: '医院北巷' }), false);
  assert.equal(isMedicalBuilding({ name: '医院西门公寓' }), false);
  assert.equal(isMedicalBuilding({ name: '医院路12号' }), false);
  assert.equal(isMedicalBuilding({ name: '诊所旁药店' }), false);
  assert.equal(isMedicalBuilding({ name: '湘茶大厦' }), false);
  assert.equal(isMedicalBuilding({}), false);
  assert.equal(isMedicalBuilding(), false);
});

test('createOsmBuildingVenueSpec registers hospital-lobby as kind=hospital without altering office template', async () => {
  const buildRoomLayout = await ensureChangshaBuildingInteriors();
  assert.equal(typeof buildRoomLayout, 'function');

  // Oral hospital
  const oralHospital = createOsmBuildingVenueSpec({
    id: 'test-oral-hospital',
    buildingName: '长沙口腔医院',
    archetypeId: 'hospital-lobby',
    footprintWidthM: 20,
    footprintDepthM: 14.4,
    floorNumber: 1,
    doorWorld: { x: 100, z: 200, yaw: 0 },
  });
  assert.ok(oralHospital);
  assert.equal(oralHospital.kind, 'hospital');
  assert.equal(oralHospital.archetypeId, 'hospital-lobby');
  assert.equal(oralHospital.name, '长沙口腔医院');
  assert.equal(verifyRoomLayoutConnectivity(oralHospital.roomLayout).allReachable, true);

  // Pure tag clinic
  const clinicSpec = createOsmBuildingVenueSpec({
    id: 'test-tag-clinic',
    buildingName: '社区服务点',
    archetypeId: 'hospital-lobby',
    footprintWidthM: 14,
    footprintDepthM: 11,
    floorNumber: 1,
    doorWorld: { x: 50, z: 80, yaw: Math.PI / 2 },
  });
  assert.ok(clinicSpec);
  assert.equal(clinicSpec.kind, 'hospital');
  assert.equal(clinicSpec.roomLayout.archetypeId, 'hospital-lobby');

  // Normal office remains unchanged
  const officeSpec = createOsmBuildingVenueSpec({
    id: 'test-office-tower',
    buildingName: '湘茶大厦',
    archetypeId: 'office-tower-lobby',
    footprintWidthM: 22,
    footprintDepthM: 15.6,
    floorNumber: 1,
    doorWorld: { x: 0, z: 0, yaw: 0 },
  });
  assert.ok(officeSpec);
  assert.equal(officeSpec.kind, 'office');
  assert.equal(OFFICE_LOBBY_DIRECTORY_SPEC.concierge.stationId, 'concierge');
  assert.equal(OFFICE_LOBBY_DIRECTORY_SPEC.archetypeId, 'office-tower-lobby');
  assert.equal(HOSPITAL_LOBBY_DIRECTORY_SPEC.triage.stationId, 'triage');
});

test('createVenueInstance builds real hospital nodes, triage station, waiting benches, 0 PointLights, and disposes cleanly', async () => {
  await ensureChangshaBuildingInteriors();
  const hospitalSpec = createOsmBuildingVenueSpec({
    id: 'r16-oral-hospital',
    buildingName: '长沙口腔医院',
    archetypeId: 'hospital-lobby',
    footprintWidthM: 20,
    footprintDepthM: 14.4,
    floorNumber: 1,
    doorWorld: { x: 10, z: 20, yaw: 0 },
  });

  const instance = createVenueInstance(THREE, { venueSpec: hospitalSpec, quality: 'high' });
  try {
    assert.equal(instance.disposed, false);
    assert.equal(instance.venueId, 'r16-oral-hospital');
    assert.ok(instance.lobbyDirectory);
    assert.equal(instance.lobbyDirectory.isHospital, true);
    assert.equal(instance.lobbyDirectory.isRetail, false);
    assert.equal(instance.lobbyDirectory.buildingName, '长沙口腔医院');
    assert.ok(Array.isArray(instance.lobbyDirectory.departments) && instance.lobbyDirectory.departments.length > 0);
    assert.equal(instance.lobbyDirectory.pointLightCount, 0);

    // Triage station is registered and reachable
    const triage = instance.getStation('triage');
    assert.ok(triage, 'hospital instance must expose triage station');
    assert.equal(instance.findStation(triage.position)?.id, 'triage');

    // Real scene nodes: triage NPC, signboard/cross, triage screen/stand, waiting benches, and zero PointLight
    const names = new Set();
    let pointLights = 0;
    instance.scene.traverse(node => {
      if (node.name) names.add(node.name);
      if (node.isPointLight) pointLights += 1;
    });
    assert.equal(pointLights, 0);
    assert.ok(names.has('hospital-triage-npc'));
    assert.ok(names.has('hospital-department-board-frame'));
    assert.ok(names.has('hospital-cross-h'));
    assert.ok(names.has('hospital-cross-v'));
    assert.ok(names.has('hospital-triage-screen'));
    assert.ok(names.has('hospital-triage-stand'));
    assert.ok(
      [...names].some(n => n.startsWith('hospital-waiting-bench-')),
      'hospital instance should include at least one waiting bench',
    );

    // Entrance movement is unblocked inward
    const moved = instance.resolveIndoorMove(instance.entrance, { x: 0, z: -0.5 });
    assert.ok(moved.z < instance.entrance.z, 'player should walk freely inward from entrance');
  } finally {
    instance.dispose();
  }
  assert.equal(instance.disposed, true);
});
