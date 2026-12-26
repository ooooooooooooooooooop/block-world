import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createGameHud, formatBuildingPlate } from '../src/game-hud.mjs';
import { DEFAULT_LOCALE, setLocale } from '../src/i18n.mjs';

function createTrackedElement(tagName = 'div') {
  let _hidden = true;
  let _textContent = '';
  const attrs = new Map();
  const children = [];
  const dataset = {};
  const style = {};
  const writes = { hidden: 0, textContent: 0 };

  const el = {
    tagName: tagName.toUpperCase(),
    id: '',
    className: '',
    dataset,
    style,
    children,
    writes,
    get hidden() {
      return _hidden;
    },
    set hidden(value) {
      writes.hidden += 1;
      _hidden = Boolean(value);
    },
    get textContent() {
      return _textContent;
    },
    set textContent(value) {
      writes.textContent += 1;
      _textContent = String(value ?? '');
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
    },
    getAttribute(name) {
      return attrs.get(name) ?? null;
    },
    addEventListener() {},
    appendChild(child) {
      children.push(child);
      child.parentNode = el;
      return child;
    },
    remove() {
      if (!el.parentNode) return;
      const idx = el.parentNode.children.indexOf(el);
      if (idx >= 0) el.parentNode.children.splice(idx, 1);
      el.parentNode = null;
    },
    querySelector(selector) {
      const match = /^\[data-([a-z-]+)\]$/.exec(selector);
      if (!match) return null;
      const key = match[1].replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      for (const child of children) {
        if (Object.hasOwn(child.dataset, key)) return child;
      }
      return null;
    },
  };
  return el;
}

function createMockHudDocument({ withExistingPlate = false } = {}) {
  const nodes = new Map();
  const body = createTrackedElement('body');

  function register(node) {
    if (node.id) nodes.set(node.id, node);
    return node;
  }

  const origAppend = body.appendChild.bind(body);
  body.appendChild = child => {
    register(child);
    return origAppend(child);
  };

  if (withExistingPlate) {
    const plate = createTrackedElement('aside');
    plate.id = 'building-plate';
    plate.hidden = true;
    const usage = createTrackedElement('span');
    usage.dataset.buildingPlateUsage = '';
    const title = createTrackedElement('strong');
    title.dataset.buildingPlateTitle = '';
    const shops = createTrackedElement('p');
    shops.dataset.buildingPlateShops = '';
    const interior = createTrackedElement('span');
    interior.dataset.buildingPlateInterior = '';
    plate.appendChild(usage);
    plate.appendChild(title);
    plate.appendChild(shops);
    plate.appendChild(interior);
    // Reset initial setup write counters
    for (const node of [plate, usage, title, shops, interior]) {
      node.writes.hidden = 0;
      node.writes.textContent = 0;
    }
    body.appendChild(plate);
  }

  return {
    body,
    createElement: tag => createTrackedElement(tag),
    getElementById(id) {
      if (nodes.has(id)) return nodes.get(id);
      if (id === 'building-plate') return null;
      const stub = createTrackedElement('div');
      stub.id = id;
      stub.width = 0;
      stub.height = 0;
      nodes.set(id, stub);
      return stub;
    },
  };
}

function withMockDocument(doc, fn) {
  const previous = globalThis.document;
  globalThis.document = doc;
  try {
    return fn();
  } finally {
    setLocale(DEFAULT_LOCALE);
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  }
}

test('displays real OSM building name, bilingual usage label, ground-floor shops and interior hint', () => {
  const doc = createMockHudDocument({ withExistingPlate: false });
  withMockDocument(doc, () => {
    const hud = createGameHud({ getJourney: () => null });
    try {
      setLocale(DEFAULT_LOCALE);
      const info = {
        area: '五一广场',
        buildingName: '平和堂商厦',
        buildingNameEn: 'Heiwado Plaza',
        areaEn: 'Wuyi Square',
        buildingKind: 'mixed-use',
        upperFloorUsage: 'residential',
        groundFloorShops: [
          { name: '茶颜悦色', nameEn: 'Sexy Tea' },
          { name: '黑色经典', nameEn: 'Classic Stinky Tofu' },
          { name: '罗森便利', nameEn: 'Lawson' },
          { name: '霸王茶姬', nameEn: 'Chagee' },
        ],
        canEnter: true,
      };

      const modelZh = hud.updateBuildingPlate(info);
      assert.ok(modelZh);
      const plate = doc.getElementById('building-plate');
      assert.ok(plate, 'lazily mounts dark-gold glass plate into document.body');
      assert.equal(plate.hidden, false);
      assert.equal(plate.dataset.buildingPlateState, 'visible');
      assert.equal(plate.dataset.buildingKind, 'mixed-use');
      assert.equal(plate.style.pointerEvents, 'none');
      assert.match(plate.style.border, /212,\s*175,\s*102/);

      const usageEl = plate.querySelector('[data-building-plate-usage]');
      const titleEl = plate.querySelector('[data-building-plate-title]');
      const shopsEl = plate.querySelector('[data-building-plate-shops]');
      const interiorEl = plate.querySelector('[data-building-plate-interior]');

      assert.equal(usageEl.hidden, false);
      assert.equal(usageEl.textContent, '底层商铺 · 住宅');
      assert.equal(titleEl.textContent, '五一广场 · 平和堂商厦');
      assert.equal(shopsEl.hidden, false);
      assert.equal(shopsEl.textContent, '底商：茶颜悦色 · 黑色经典 · 罗森便利 等 4 家');
      assert.equal(interiorEl.hidden, false);
      assert.equal(interiorEl.textContent, '可进入室内');

      // Switch to English locale and refresh
      setLocale('en');
      hud.resetLocale();
      hud.updateBuildingPlate(info);
      assert.equal(usageEl.textContent, 'Ground Shops · Residential');
      assert.equal(titleEl.textContent, 'Wuyi Square · Heiwado Plaza');
      assert.equal(shopsEl.textContent, 'Ground floor: Sexy Tea · Classic Stinky Tofu · Lawson (+1)');
      assert.equal(interiorEl.textContent, 'Interior accessible');
    } finally {
      hud.dispose();
    }
    assert.equal(doc.body.children.length, 0, 'dispose removes dynamically mounted plate');
  });
});

test('strict dirty-check signature prevents redundant DOM writes on unchanged frames and syncs via update(state.nearbyBuilding)', () => {
  const doc = createMockHudDocument({ withExistingPlate: true });
  withMockDocument(doc, () => {
    const hud = createGameHud({ getJourney: () => null });
    const plate = doc.getElementById('building-plate');
    const titleEl = plate.querySelector('[data-building-plate-title]');
    const usageEl = plate.querySelector('[data-building-plate-usage]');
    const shopsEl = plate.querySelector('[data-building-plate-shops]');
    const interiorEl = plate.querySelector('[data-building-plate-interior]');

    try {
      const building = {
        buildingName: '长沙国金中心',
        buildingKind: 'office',
        groundFloorShops: [{ name: '茶颜悦色' }],
      };

      // First update via state.nearbyBuilding writes once
      hud.update({ nearbyBuilding: building });
      assert.equal(plate.hidden, false);
      assert.equal(titleEl.textContent, '长沙国金中心');
      assert.equal(usageEl.textContent, '写字楼');

      const snapshotWrites = {
        plateHidden: plate.writes.hidden,
        titleText: titleEl.writes.textContent,
        usageText: usageEl.writes.textContent,
        shopsText: shopsEl.writes.textContent,
        interiorText: interiorEl.writes.textContent,
      };

      // Repeated frames with equivalent fresh objects must produce ZERO DOM writes
      for (let i = 0; i < 60; i += 1) {
        hud.update({
          nearbyBuilding: {
            buildingName: '长沙国金中心',
            buildingKind: 'office',
            groundFloorShops: [{ name: '茶颜悦色' }],
          },
        });
        hud.updateBuildingPlate({
          buildingName: '长沙国金中心',
          buildingKind: 'office',
          groundFloorShops: [{ name: '茶颜悦色' }],
        });
      }

      assert.deepEqual(
        {
          plateHidden: plate.writes.hidden,
          titleText: titleEl.writes.textContent,
          usageText: usageEl.writes.textContent,
          shopsText: shopsEl.writes.textContent,
          interiorText: interiorEl.writes.textContent,
        },
        snapshotWrites,
        'no DOM writes when buildingInfo signature is unchanged',
      );

      // Passing update({}) without nearbyBuilding property must not clobber plate
      hud.update({});
      assert.equal(plate.hidden, false);
      assert.equal(plate.writes.hidden, snapshotWrites.plateHidden);

      // Changing building triggers an update
      hud.update({
        nearbyBuilding: {
          buildingName: '贾谊故居',
          buildingKind: 'historic',
        },
      });
      assert.equal(titleEl.textContent, '贾谊故居');
      assert.equal(usageEl.textContent, '历史建筑');
      assert.equal(shopsEl.hidden, true);
      assert.equal(titleEl.writes.textContent, snapshotWrites.titleText + 1);
    } finally {
      hud.dispose();
    }
  });
});

test('rechecks street-bar deduplication when entering and exiting the same building without a new presenter snapshot', () => {
  const doc = createMockHudDocument({ withExistingPlate: true });
  withMockDocument(doc, () => {
    const hud = createGameHud({ getJourney: () => null });
    const plate = doc.getElementById('building-plate');
    const line = doc.getElementById('street-life-line');
    const bar = doc.getElementById('street-life-bar');
    const name = '长沙口腔医院';
    try {
      bar.hidden = line.hidden = false;
      line.textContent = name;
      hud.updateBuildingPlate({ buildingName: name });
      assert.equal(plate.hidden, true);

      line.textContent = '服务柜台 · 约 16 米 · 靠近办理';
      hud.update({});
      assert.equal(plate.hidden, false);
      assert.equal(plate.style.opacity, '1');
      assert.equal(plate.querySelector('[data-building-plate-title]').textContent, name);

      line.textContent = name;
      hud.update({});
      assert.equal(plate.hidden, true);
      hud.updateBuildingPlate(null);
      bar.hidden = true;
      hud.update({});
      assert.equal(plate.hidden, true);
    } finally {
      hud.dispose();
    }
  });
});

test('auto-hides on null/empty/nameless buildingInfo and never fabricates placeholder names', () => {
  const doc = createMockHudDocument({ withExistingPlate: true });
  withMockDocument(doc, () => {
    const hud = createGameHud({ getJourney: () => null });
    const plate = doc.getElementById('building-plate');
    try {
      // Initial empty values keep plate hidden with zero DOM writes
      for (const emptyValue of [null, undefined, {}, { buildingName: '   ' }, { buildingName: '', communityName: '  ', groundFloorShops: [] }]) {
        assert.equal(hud.updateBuildingPlate(emptyValue), null);
        assert.equal(plate.hidden, true);
      }
      assert.equal(plate.writes.hidden, 0);

      // Show a real shop-only building, then walk away to null
      const shopOnly = hud.updateBuildingPlate({
        groundFloorShops: [{ name: '文和友老长沙龙虾馆' }],
      });
      assert.equal(shopOnly.title, '文和友老长沙龙虾馆');
      assert.equal(shopOnly.usage, '沿街商铺');
      assert.equal(plate.hidden, false);

      const writesBeforeHide = plate.writes.hidden;
      hud.update({ nearbyBuilding: null });
      assert.equal(plate.hidden, true);
      assert.equal(plate.writes.hidden, writesBeforeHide + 1);

      // Further null frames perform zero writes
      hud.update({ nearbyBuilding: null });
      hud.updateBuildingPlate({});
      assert.equal(plate.writes.hidden, writesBeforeHide + 1);
    } finally {
      hud.dispose();
    }
  });
});

test('contains zero forbidden tourism/modal terms, zero PointLight, and zero requestAnimationFrame in building plate logic', async () => {
  const forbiddenPattern = /(打卡|明信片|印章|拍照留念|游客导览|强制弹窗)/;
  const samples = [
    { area: '太平街', buildingName: '贾谊故居', buildingKind: 'historic', canEnter: true },
    { communityName: '五一新村', buildingName: '3栋', buildingKind: 'mixed-use', upperFloorUsage: 'residential', groundFloorShops: ['米粉店', '便利店'] },
    { buildingName: '湘江财富金融中心', buildingKind: 'mixed-use', upperFloorUsage: 'office', groundFloorShops: ['咖啡馆'] },
    { buildingName: '长沙市图书馆', buildingKind: 'civic', canEnter: true },
    { communityName: '化龙池小区', buildingKind: 'residential' },
    { buildingName: '海信广场', buildingKind: 'commercial', groundFloorShops: ['茶颜悦色'] },
  ];

  for (const locale of [DEFAULT_LOCALE, 'en']) {
    for (const sample of samples) {
      const model = formatBuildingPlate(sample, locale);
      assert.ok(model);
      const joined = [model.usage, model.title, model.shopsLine, model.interiorLine].join(' ');
      assert.doesNotMatch(joined, forbiddenPattern, `forbidden term in ${joined}`);
    }
  }

  const hudSource = await readFile(new URL('../src/game-hud.mjs', import.meta.url), 'utf8');
  const start = hudSource.indexOf('const BUILDING_PLATE_USAGE_LABELS');
  const end = hudSource.indexOf('export function createGameHud');
  assert.ok(start > 0 && end > start);
  const plateBlock = hudSource.slice(start, end);
  assert.doesNotMatch(plateBlock, /PointLight|requestAnimationFrame|showModal|alert\(|confirm\(/);
  assert.doesNotMatch(plateBlock, forbiddenPattern);
});

test('WP-U2: building-plate docks below top-left minimap, fades out after 3.5s without resetting on same buildingId ticks, and cleans up on dispose', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const doc = createMockHudDocument({ withExistingPlate: false });
  withMockDocument(doc, () => {
    const hud = createGameHud({ getJourney: () => null });
    try {
      hud.updateBuildingPlate({
        buildingId: 'osm-1001',
        buildingName: '平和堂商厦',
        buildingKind: 'commercial',
      });
      const plate = doc.getElementById('building-plate');
      assert.ok(plate);
      assert.equal(plate.style.top, 'calc(env(safe-area-inset-top, 0px) + 152px)');
      assert.equal(plate.style.left, '12px');
      assert.equal(plate.style.bottom, 'auto');
      assert.equal(plate.style.padding, '4px 10px');
      assert.equal(plate.style.transition, 'opacity 260ms ease');
      assert.equal(plate.style.opacity, '1');
      assert.equal(plate.dataset.buildingPlateState, 'visible');

      // 500ms ticks with the same buildingId must NOT reset the 3500ms fade timer
      t.mock.timers.tick(2000);
      hud.update({
        nearbyBuilding: {
          buildingId: 'osm-1001',
          buildingName: '平和堂商厦',
          buildingKind: 'commercial',
        },
      });
      assert.equal(plate.style.opacity, '1');

      // Advancing remaining 1500ms (total 3500ms) fades out the plate
      t.mock.timers.tick(1500);
      assert.equal(plate.style.opacity, '0');
      assert.equal(plate.dataset.buildingPlateState, 'faded');

      // Switching to a new buildingId restores opacity and starts a fresh 3500ms window
      hud.updateBuildingPlate({
        buildingId: 'osm-2002',
        buildingName: '长沙国金中心',
        buildingKind: 'office',
      });
      assert.equal(plate.style.opacity, '1');
      assert.equal(plate.dataset.buildingPlateState, 'visible');

      // Disposing before 3500ms clears the pending timer safely
      t.mock.timers.tick(1000);
      hud.dispose();
      t.mock.timers.tick(4000);
      assert.equal(plate.style.opacity, '1');
    } finally {
      hud.dispose();
    }
  });
});
