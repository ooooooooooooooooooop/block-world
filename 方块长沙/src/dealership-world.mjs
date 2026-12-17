import streetLife from '../data/street-life.json' with { type: 'json' };
import { RENTAL_SHOPS } from './rental-shop.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';
import { createVehicleModel as buildVehicleModel } from './vehicle-models.mjs';

const layouts = {
  'wuyi-rental': { kinds: ['city-hatchback', 'hybrid-sedan', 'canopy-trike'], spacing: 3.4 },
  'xiangjiang-rental': { kinds: ['sport-coupe', 'luxury-sedan', 'urban-suv'], spacing: 3.8 },
  'taiping-rental': { kinds: ['retro-moped', 'sport-moto'], spacing: 2.2 },
};

// All offsets are authored staging in world metres, relative to the rental anchor.
export const DEALERSHIP_LAYOUTS = Object.freeze(Object.fromEntries(RENTAL_SHOPS.map(shop => {
  const { yaw } = streetLife.spots.find(spot => spot.id === shop.anchorId);
  const { kinds, spacing } = layouts[shop.id];
  function place(offsetX, offsetZ) {
    return Object.freeze({
      x: shop.x + offsetX * Math.cos(yaw) + offsetZ * Math.sin(yaw),
      z: shop.z - offsetX * Math.sin(yaw) + offsetZ * Math.cos(yaw),
      yaw, estimated: true, anchorId: shop.anchorId,
    });
  }
  const slots = kinds.map((kind, index) => Object.freeze({
    ...place((index - (kinds.length - 1) / 2) * spacing, 4), kind, width: spacing,
  }));
  return [shop.id, Object.freeze({ slots: Object.freeze(slots), deliveryBay: place(0, -5) })];
})));

export function getDeliveryBay(shopId) {
  return Object.hasOwn(DEALERSHIP_LAYOUTS, shopId) ? DEALERSHIP_LAYOUTS[shopId].deliveryBay : null;
}

export function createDealershipShowcase(THREE, {
  createVehicleModel = buildVehicleModel, shopId, displayKinds, heightAt = () => 0,
} = {}) {
  if (!Object.hasOwn(DEALERSHIP_LAYOUTS, shopId)) throw new RangeError('Unknown dealership');
  const { slots, deliveryBay } = DEALERSHIP_LAYOUTS[shopId];
  if (displayKinds !== undefined && (!Array.isArray(displayKinds) || displayKinds.length > slots.length)) {
    throw new RangeError('Invalid dealership display list');
  }
  const root = new THREE.Group();
  root.name = `dealership-${shopId}`;
  root.userData.renderDomain = 'mutable-slot';
  const plinth = new THREE.BoxGeometry(1, 1, 1);
  const displaySurface = new THREE.MeshStandardMaterial({ color: 0x263744, roughness: 0.83 });
  const deliverySurface = new THREE.MeshStandardMaterial({ color: 0x496350, roughness: 0.9 });
  const models = new Array(slots.length);
  const mounts = [];
  let disposed = false;

  function addPlinth(place, width, depth, material, height) {
    const mesh = new THREE.Mesh(plinth, material);
    mesh.userData.renderDomain = 'mutable-slot';
    mesh.scale.set(width, height, depth);
    mesh.position.set(place.x, heightAt(place.x, place.z) + height / 2, place.z);
    mesh.rotation.y = place.yaw;
    root.add(mesh);
    return mesh;
  }

  function swapDisplayVehicle(slotIndex, newKind) {
    if (disposed) throw new Error('Dealership showcase is disposed');
    const slot = Number.isInteger(slotIndex) && slots[slotIndex];
    if (!slot) throw new RangeError('Unknown display slot');
    const spec = vehicleSpec(newKind);
    if (!spec || spec.dimensions.width > slot.width - 0.3) throw new RangeError('Vehicle does not fit display slot');
    const next = createVehicleModel(newKind);
    next.root.traverse(node => { node.userData.renderDomain = 'mutable-slot'; });
    const mount = mounts[slotIndex];
    next.root.position.set(slot.x, mount.position.y + mount.scale.y / 2, slot.z);
    next.root.rotation.y = slot.yaw;
    const previous = models[slotIndex];
    root.add(next.root);
    models[slotIndex] = next;
    previous?.dispose();
    return next.root;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const model of models) model?.dispose();
    root.removeFromParent();
    root.clear();
    models.length = 0;
    mounts.length = 0;
    plinth.dispose();
    displaySurface.dispose();
    deliverySurface.dispose();
  }

  try {
    addPlinth(deliveryBay, 3, 5.6, deliverySurface, 0.025);
    slots.forEach((slot, index) => {
      mounts.push(addPlinth(slot, slot.width - 0.24, 5.7, displaySurface, 0.13));
      swapDisplayVehicle(index, displayKinds?.[index] ?? slot.kind);
    });
  } catch (error) {
    dispose();
    throw error;
  }
  return Object.freeze({ root, swapDisplayVehicle, dispose, getDeliveryBay(id = shopId) {
    const bay = getDeliveryBay(id);
    return bay && { ...bay, y: heightAt(bay.x, bay.z) };
  } });
}
