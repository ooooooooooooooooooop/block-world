import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyRelativeDirection } from '../src/nearby-interaction.mjs';
import { buildSharedRideSheet, formatNearestDockText } from '../src/mobility-sheet-ui.mjs';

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
      hasAttribute(name) {
        return this.attributes.has(name);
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

test('classifyRelativeDirection maps due-north target across cardinal yaws', () => {
  // Due north in world XZ is (dx=0, dz=-100)
  assert.equal(classifyRelativeDirection(0, -100, 0), '正前方');
  assert.equal(classifyRelativeDirection(0, -100, Math.PI / 2), '左侧');
  assert.equal(classifyRelativeDirection(0, -100, -Math.PI / 2), '右侧');
  assert.equal(classifyRelativeDirection(0, -100, Math.PI), '身后');
  assert.equal(classifyRelativeDirection(0, -100, -Math.PI), '身后');
});

test('classifyRelativeDirection maps oblique front directions', () => {
  assert.equal(classifyRelativeDirection(50, -50, 0), '右前方');
  assert.equal(classifyRelativeDirection(-50, -50, 0), '左前方');
});

test('formatNearestDockText omits extra separators when fields are missing', () => {
  assert.equal(
    formatNearestDockText({ source: 'active', label: '五一广场停放点', direction: '北', relativeDirection: '左前方', distance: 142.4 }, s => s),
    '最近可用车：五一广场停放点 北 · 左前方 · 约 142 米'
  );
  assert.equal(
    formatNearestDockText({ source: 'active', label: '五一广场停放点', direction: '', relativeDirection: '', distance: 80 }, s => s),
    '最近可用车：五一广场停放点 约 80 米'
  );
  assert.equal(
    formatNearestDockText({ source: 'catalog', label: '橘子洲停放点', direction: '西', relativeDirection: '', distance: 310 }, s => s),
    '最近停放点：橘子洲停放点 西 · 约 310 米 · 走近停放点后将自动加载并可扫码骑行'
  );
  assert.equal(
    formatNearestDockText({ source: 'active', label: 'A', direction: '北', relativeDirection: '正前方', distance: Number.NaN }, s => s),
    ''
  );
});

test('buildSharedRideSheet renders active and catalog dock guidance with data-shared-ride-direction and keeps catalog non-scannable', () => {
  const doc = createMockDocument();

  const activeSheet = buildSharedRideSheet(doc, {
    candidate: {
      nearestVehicle: {
        id: 'dock-active',
        label: '五一广场停放点',
        source: 'active',
        direction: '北',
        relativeDirection: '左前方',
        distance: 142,
        vehicleKind: 'shared-ebike',
        rateText: '12 长沙币/小时',
      },
    },
    t: s => s,
  });
  const activeDirEl = activeSheet.queryAll(n => n.hasAttribute('data-shared-ride-direction'))[0];
  assert.ok(activeDirEl);
  assert.equal(activeDirEl.textContent, '最近可用车：五一广场停放点 北 · 左前方 · 约 142 米');
  const activeButtons = activeSheet.queryAll(n => n.tagName === 'BUTTON');
  assert.equal(activeButtons[0].disabled, true);

  const catalogSheet = buildSharedRideSheet(doc, {
    candidate: {
      nearestVehicle: {
        id: 'dock-catalog',
        label: '橘子洲停放点',
        source: 'catalog',
        direction: '东',
        relativeDirection: '右前方',
        distance: 260,
        vehicleKind: 'shared-ebike',
        rateText: '12 长沙币/小时',
      },
    },
    t: s => s,
  });
  const catalogDirEl = catalogSheet.queryAll(n => n.hasAttribute('data-shared-ride-direction'))[0];
  assert.ok(catalogDirEl);
  assert.equal(catalogDirEl.textContent, '最近停放点：橘子洲停放点 东 · 右前方 · 约 260 米 · 走近停放点后将自动加载并可扫码骑行');
  const catalogButtons = catalogSheet.queryAll(n => n.tagName === 'BUTTON');
  assert.equal(catalogButtons[0].disabled, true);
});

test('world.mjs computes relativeDirection safely and app.mjs refreshes only [data-shared-ride-direction] every 500ms', () => {
  const worldSrc = readFileSync('src/world.mjs', 'utf8');
  assert.match(worldSrc, /import\s*\{[^}]*classifyRelativeDirection[^}]*\}\s*from\s*'\.\/nearby-interaction\.mjs'/);
  assert.match(worldSrc, /const hasRelative=Number\.isFinite\(dx\)&&Number\.isFinite\(dz\)&&Number\.isFinite\(player\.yaw\)&&Math\.hypot\(dx,dz\)>1e-6;/);
  assert.match(worldSrc, /relativeDirection:?\s*,?\s*\n\s*source:nearest\.source/);

  const appSrc = readFileSync('src/app.mjs', 'utf8');
  assert.match(appSrc, /else if\(!hasMountable&&nearestVehicle&&typeof mobilitySheetUi\.formatNearestDockText==='function'\)/);
  assert.match(appSrc, /sheet\.querySelector\?\.\('\[data-shared-ride-direction\]'\)/);
  assert.match(appSrc, /if\(dirEl\.textContent!==nextText\)dirEl\.textContent=nextText;/);
  assert.match(appSrc, /\},500\);/);
});
