import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { SCOOTER_PART_IDS } from '../src/scooter-model.mjs';
import { VEHICLE_CATALOG, vehicleSpec } from '../src/vehicle-contract.mjs';
import { createVehicleModel } from '../src/vehicle-models.mjs';

const wheelCounts = {
  bike: 2, 'road-bike': 2, skateboard: 4, 'folding-bike': 2, scooter: 2,
  'smart-ebike': 2, 'retro-moped': 2, 'sport-moto': 2,
  'cargo-trike': 3, 'canopy-trike': 3, 'micro-ev': 4, 'changsha-taxi': 4, 'food-van': 4,
  'hybrid-sedan': 4, 'city-hatchback': 4, 'star-hatch': 4, 'urban-suv': 4, 'sport-coupe': 4, 'cargo-van': 4,
  'luxury-suv': 4, 'luxury-sedan': 4, 'hardcore-g': 4, supercar: 4, 'heavy-adv': 2,
};
const edge = [-.5, .5];
const matrix = new THREE.Matrix4(), point = new THREE.Vector3();
function near(actual, expected, label, tolerance = 1e-6) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${label}: ${actual}, expected ${expected}`);
}

function measure(mesh, start = 0, count = mesh.count) {
  const bounds = new THREE.Box3();
  for (let i = start; i < start + count; i++) {
    mesh.getMatrixAt(i, matrix);
    matrix.premultiply(mesh.matrixWorld);
    for (const x of edge) for (const y of edge) for (const z of edge) {
      bounds.expandByPoint(point.set(x, y, z).applyMatrix4(matrix));
    }
  }
  return bounds;
}

function tireBounds(root, id) {
  if (id === 'bike') {
    const parts = root.getObjectByName('shared-bike').children.find(node => node.count > 2);
    // The shared bike packs 13 frame/fork instances before its two wheels.
    return [measure(parts, 13, 16), measure(parts, 31, 16)];
  }
  const tires = [];
  root.traverse(node => {
    if (node.name === 'tread' || /^scooter-(front|rear)-tire$/.test(node.name)) tires.push(measure(node));
  });
  return tires;
}

assert.deepEqual(Object.keys(VEHICLE_CATALOG).sort(), Object.keys(wheelCounts).sort());
for (const [id, count] of Object.entries(wheelCounts)) {
  test(`${id}: catalog envelope, grounded wheels, instancing and resource lifecycle`, t => {
    const spec = vehicleSpec(id);
    const scene = new THREE.Group();
    const vehicle = createVehicleModel(id);
    const { root } = vehicle;
    t.after(vehicle.dispose);
    assert.equal(vehicle.vehicleId, id);
    assert.equal(vehicle.chassis, spec.chassis);
    scene.add(root);
    scene.updateMatrixWorld(true);

    const bounds = new THREE.Box3();
    root.traverseVisible(node => {
      if (node.isInstancedMesh) bounds.union(measure(node));
    });
    const { width, height, length, wheelbase, trackWidth } = spec.dimensions;
    const size = bounds.getSize(new THREE.Vector3());
    near(size.x, width, 'width');
    near(size.y, height, 'height');
    near(size.z, length, 'length');

    const tires = tireBounds(root, id);
    assert.equal(tires.length, count);
    for (const tire of tires) near(tire.min.y, 0, 'wheel contact');
    const hubs = tires.map(tire => tire.getCenter(new THREE.Vector3()));
    const span = axis => Math.max(...hubs.map(hub => hub[axis])) - Math.min(...hubs.map(hub => hub[axis]));
    near(span('x'), trackWidth, 'track width');
    near(span('z'), wheelbase, 'wheelbase', ['bike', 'scooter'].includes(id) ? .08 : 1e-6);

    const geometries = new Set(), resources = new Set();
    root.traverse(node => {
      assert.equal(Boolean(node.isPointLight), false);
      if (node.isMesh) {
        assert.ok(node.isInstancedMesh);
        assert.ok(node.geometry.isBufferGeometry);
        assert.ok(node.geometry.type === 'BoxGeometry' || node.geometry.name === 'voxel-wedge',
          `${id}: unexpected geometry ${node.geometry.type}/${node.geometry.name}`);
        geometries.add(node.geometry);
        for (const resource of [node, node.geometry, node.material]) resources.add(resource);
      }
    });
    const boxes = [...geometries].filter(g => g.type === 'BoxGeometry');
    const wedges = [...geometries].filter(g => g.name === 'voxel-wedge');
    assert.equal(boxes.length, 1, `${id}: one shared box geometry`);
    assert.ok(wedges.length <= 1, `${id}: at most one shared wedge geometry`);
    assert.ok(resources.size > 2);
    const disposals = new Map();
    for (const resource of resources) {
      disposals.set(resource, 0);
      resource.addEventListener('dispose', () => disposals.set(resource, disposals.get(resource) + 1));
    }

    const pose = { distance: .4, steer: .18, lean: -.13, pitch: .08, speed: 6, nightWeight: .8 };
    for (let i = 0; i < 3; i++) {
      vehicle.setLoadout({ modelId: id, paint: '#489485' });
      vehicle.update(pose);
      scene.updateMatrixWorld(true);
      near(Math.min(...tireBounds(root, id).map(tire => tire.min.y)), 0, 'moving contact');
      vehicle.park();
      vehicle.park();
      assert.equal(scene.children.length, 2);
      assert.equal(root.children.length, 0);
      vehicle.update(pose);
      scene.updateMatrixWorld(true);
      const parked = scene.children.find(node => node !== root);
      for (const tire of tireBounds(parked, id)) near(tire.min.y, 0, 'parked wheel contact');
      vehicle.unpark();
      vehicle.unpark();
      assert.deepEqual(scene.children, [root]);
    }
    assert.ok([...disposals.values()].every(value => value === 0));
    vehicle.park();
    vehicle.dispose();
    vehicle.dispose();
    vehicle.park();
    vehicle.unpark();
    vehicle.update(pose);
    vehicle.setLoadout(null);
    assert.equal(scene.children.length, 0);
    assert.equal(root.children.length, 0);
    assert.ok([...disposals.values()].every(value => value === 1));
  });
}

test('loadout changes reuse painted batches and keep taxi trim and scooter accessories', t => {
  const taxi = createVehicleModel('changsha-taxi', { loadout: { paint: 'green-white' } });
  t.after(taxi.dispose);
  const paint = taxi.root.getObjectByName('paint');
  const trim = taxi.root.getObjectByName('body');
  const oldColors = trim.instanceColor.array.slice();
  assert.equal(paint.material.color.getHex(), 0x28896c);
  taxi.setLoadout();
  assert.equal(taxi.root.getObjectByName('paint'), paint);
  assert.equal(paint.material.color.getHex(), 0x177eb8);
  assert.deepEqual(trim.instanceColor.array, oldColors);

  const scooter = createVehicleModel('scooter', {
    loadout: { modelId: 'scooter', rear: SCOOTER_PART_IDS.delivery },
  });
  t.after(scooter.dispose);
  assert.equal(scooter.root.getObjectByName('scooter-delivery-box').visible, true);
  scooter.setLoadout(null);
  assert.equal(scooter.root.getObjectByName('scooter-delivery-box').visible, false);
});

test('premium silhouettes retain distinguishing geometry beyond their paint', t => {
  function parts(id, batch) {
    const model = createVehicleModel(id);
    t.after(model.dispose);
    const mesh = model.root.getObjectByName(batch);
    const { width, height, length } = vehicleSpec(id).dimensions;
    return Array.from({ length: mesh.count }, (_, index) => {
      mesh.getMatrixAt(index, matrix);
      const m = matrix.elements;
      return { x: m[12] / width, y: m[13] / height, z: m[14] / length,
        width: m[0] / width, height: m[5] / height, depth: m[10] / length };
    });
  }
  const suvBars = parts('luxury-suv', 'lamps').filter(part => part.width > .9 && part.height < .04);
  assert.equal(suvBars.length, 2);
  assert.ok(suvBars.some(part => part.z < -.45) && suvBars.some(part => part.z > .45));

  const sedan = parts('luxury-sedan', 'paint');
  assert.ok(sedan.some(part => part.z < -.3 && part.y > .52 && part.y < .62));
  assert.ok(sedan.some(part => part.z > .3 && part.y > .52 && part.y < .62));
  assert.ok(sedan.some(part => part.y > .92 && part.depth > .35));

  const offroader = parts('hardcore-g', 'body');
  assert.ok(offroader.some(part => part.z > .43 && part.y > .57 && part.width > .3 && part.height > .38));
  assert.equal(offroader.filter(part => Math.abs(part.x) > .45 && part.y > .47 && part.depth > .21).length, 4);

  const supercar = parts('supercar', 'body');
  assert.ok(supercar.some(part => part.z > .35 && part.y > .8 && part.width > .9));
  const seams = supercar.filter(part => Math.abs(part.x) > .48 && part.depth > .05 && part.depth < .06);
  assert.equal(seams.length, 10);
  assert.ok(seams[0].y < seams[4].y && seams[0].z > seams[4].z);

  const adv = parts('heavy-adv', 'body');
  assert.ok(adv.some(part => part.z < -.24 && part.y > .95 && part.width > .3));
  assert.equal(adv.filter(part => part.z > .25 && part.depth > .2 && part.height > .15).length, 3);
});

test('unknown vehicle IDs fail before allocating model resources', () => {
  assert.throws(() => createVehicleModel('__proto__'), RangeError);
});
