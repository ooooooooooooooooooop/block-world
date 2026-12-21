import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compassDirection, findNearestSharedDock } from '../src/shared-dock-locator.mjs';
import { buildSharedRideSheet } from '../src/mobility-sheet-ui.mjs';

function createMockDocument() {
  function makeNode(tag) {
    const node = {
      tagName: tag.toUpperCase(),
      className: '',
      children: [],
      attributes: new Map(),
      dataset: {},
      disabled: false,
      type: '',
      onclick: null,
      textContent: '',
      setAttribute(name, value) {
        this.attributes.set(name, String(value));
      },
      getAttribute(name) {
        return this.attributes.get(name) ?? null;
      },
      append(...items) {
        for (const item of items) this.children.push(item);
      },
      appendChild(item) {
        this.children.push(item);
        return item;
      },
      queryAll(predicate) {
        const out = [];
        const walk = cur => {
          if (predicate(cur)) out.push(cur);
          for (const child of cur.children ?? []) walk(child);
        };
        walk(this);
        return out;
      },
    };
    return node;
  }

  return {
    createElement(tag) {
      return makeNode(tag);
    },
    createElementNS(_ns, tag) {
      return makeNode(tag);
    },
  };
}

test('compassDirection maps all 8 world XZ directions and zero vector', () => {
  assert.equal(compassDirection(0, 0), '');
  assert.equal(compassDirection(10, 0), '东');
  assert.equal(compassDirection(10, 10), '东南');
  assert.equal(compassDirection(0, 10), '南');
  assert.equal(compassDirection(-10, 10), '西南');
  assert.equal(compassDirection(-10, 0), '西');
  assert.equal(compassDirection(-10, -10), '西北');
  assert.equal(compassDirection(0, -10), '北');
  assert.equal(compassDirection(10, -10), '东北');
});

test('findNearestSharedDock filters strictly to scooter-dock and never returns candidate', () => {
  const result = findNearestSharedDock({
    from: { x: 0, z: 0 },
    activeDocks: [
      { id: 'tea-1', kind: 'tea', label: '湘韵茶铺', x: 5, z: 0 },
      { id: 'owned-1', kind: 'bike', label: '自有单车', x: 2, z: 0 },
    ],
    catalogDocks: [
      { id: 'dock-a', kind: 'scooter-dock', label: '五一广场停放点', x: 0, z: -120 },
    ],
    maxRadius: 250,
  });

  assert.ok(result);
  assert.equal(result.id, 'dock-a');
  assert.equal(result.name, '五一广场停放点');
  assert.equal(result.source, 'catalog');
  assert.equal(result.direction, '北');
  assert.equal(result.distance, 120);
  assert.equal(result.withinRadius, true);
  assert.equal(result.vehicleKind, 'shared-ebike');
  assert.equal(result.rateText, '12 长沙币/小时');
  assert.equal('candidate' in result, false);
});

test('findNearestSharedDock prefers active source for duplicate id and tie-breaks by id', () => {
  const dedup = findNearestSharedDock({
    from: { x: 0, z: 0 },
    activeDocks: [{ id: 'wuyi-dock', kind: 'scooter-dock', label: '共享电单车', x: 40, z: 0 }],
    catalogDocks: [{ id: 'wuyi-dock', kind: 'scooter-dock', label: '共享电单车', x: 40, z: 0 }],
  });
  assert.equal(dedup.source, 'active');

  const tie = findNearestSharedDock({
    from: { x: 0, z: 0 },
    catalogDocks: [
      { id: 'dock-z', kind: 'scooter-dock', label: 'Z', x: 300, z: 0 },
      { id: 'dock-a', kind: 'scooter-dock', label: 'A', x: 0, z: 300 },
    ],
    maxRadius: 250,
  });
  assert.equal(tie.id, 'dock-a');
  assert.equal(tie.distance, 300);
  assert.equal(tie.withinRadius, false);
});

test('findNearestSharedDock locates wuyi-dock from real street-life.json', () => {
  const streetLife = JSON.parse(readFileSync('data/street-life.json', 'utf8'));
  const docks = streetLife.spots.filter(spot => spot.kind === 'scooter-dock');
  assert.ok(docks.length >= 6);

  const nearest = findNearestSharedDock({
    from: { x: -2780, z: -20 },
    activeDocks: [],
    catalogDocks: docks,
    maxRadius: 250,
  });
  assert.equal(nearest.id, 'wuyi-dock');
  assert.equal(nearest.source, 'catalog');
  assert.equal(nearest.withinRadius, true);
  assert.ok(nearest.distance > 0 && nearest.distance < 40);
});

test('buildSharedRideSheet renders catalog and active nearestVehicle guidance without empty message', () => {
  const doc = createMockDocument();

  const catalogDock = findNearestSharedDock({
    from: { x: -2780, z: -20 },
    activeDocks: [],
    catalogDocks: [{ id: 'wuyi-dock', kind: 'scooter-dock', label: '五一广场停放点', x: -2758, z: -41 }],
    maxRadius: 250,
  });
  const catalogSheet = buildSharedRideSheet(doc, {
    candidate: { nearestVehicle: catalogDock },
    onRefresh: () => {},
    t: s => s,
  });
  assert.equal(catalogSheet.dataset.mode, 'out-of-range');
  assert.equal(catalogSheet.dataset.dockSource, 'catalog');
  const catalogHint = catalogSheet.queryAll(n => n.className.includes('v7-mobility-hint'))[0];
  assert.match(catalogHint.textContent, /五一广场停放点/);
  assert.match(catalogHint.textContent, /东北/);
  assert.match(catalogHint.textContent, /走近停放点后将自动加载并可扫码骑行/);
  assert.doesNotMatch(catalogHint.textContent, /当前半径 250 米内无可用共享车辆/);
  const catalogBilling = catalogSheet.queryAll(n => n.className.includes('v7-mobility-billing'))[0];
  assert.equal(catalogBilling.textContent, '12 长沙币/小时');

  const activeSheet = buildSharedRideSheet(doc, {
    candidate: {
      nearestVehicle: {
        id: 'jiefang-dock',
        name: '解放西停放点',
        direction: '南',
        distance: 280,
        source: 'active',
        vehicleKind: 'shared-ebike',
        rateText: '12 长沙币/小时',
      },
    },
    onRefresh: () => {},
    t: s => s,
  });
  const activeHint = activeSheet.queryAll(n => n.className.includes('v7-mobility-hint'))[0];
  assert.match(activeHint.textContent, /解放西停放点/);
  assert.match(activeHint.textContent, /南/);
  assert.match(activeHint.textContent, /280 米/);
  const activeBilling = activeSheet.queryAll(n => n.className.includes('v7-mobility-billing'))[0];
  assert.equal(activeBilling.textContent, '12 长沙币/小时');
});
