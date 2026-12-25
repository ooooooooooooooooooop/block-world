import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Color, MathUtils } from 'three';

import {
  resolveTimeOfDayPhase,
  sampleTimeOfDay,
  formatClockHour,
} from '../src/time-of-day.mjs';
import { resolveCityLighting } from '../src/city-lighting.mjs';
import {
  CHANGSHA_COMMERCIAL_DISTRICTS,
  alignRealDistrictAndMallPois,
  toSimplifiedZh,
} from '../src/changsha-commercial-districts.mjs';
import {
  createMapController,
  createLabelCollisionGrid,
  layoutCityMapPlaces,
  pickCityMapMarker,
  expandClusterView,
  formatMapDisplayName,
  clusterScreenDistanceForScale,
} from '../src/app-map.mjs';
import { mapProjection } from '../src/map-navigation.mjs';
import { bindCharacterCreator } from '../src/app-character-creator.mjs';
import { DEFAULT_PLAYER_APPEARANCE } from '../src/player-appearance.mjs';
import { setLocale } from '../src/i18n.mjs';

const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const stylesCss = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
const creatorSrc = readFileSync(new URL('../src/app-character-creator.mjs', import.meta.url), 'utf8');
const i18nEnSrc = readFileSync(new URL('../src/i18n-en.mjs', import.meta.url), 'utf8');
const realPois = JSON.parse(readFileSync(new URL('../data/pois.json', import.meta.url), 'utf8'));

function rectsOverlap(a, b, pad = 0) {
  if (!a || !b) return false;
  return (
    a.x - pad < b.x + b.width &&
    b.x - pad < a.x + a.width &&
    a.y - pad < b.y + b.height &&
    b.y - pad < a.y + a.height
  );
}

const smooth = t => t * t * (3 - 2 * t);

test('WP4.1 时段文案独立于光照插值，11:59 不显示清晨且全天边界准确', () => {
  const cases = [
    [0, '深夜'],
    [4 + 59 / 60, '深夜'],
    [5, '黎明'],
    [5.5, '黎明'],
    [6 + 29 / 60, '黎明'],
    [6.5, '清晨'],
    [8.5, '清晨'],
    [8 + 59 / 60, '清晨'],
    [9, '上午'],
    [10.5, '上午'],
    [11 + 59 / 60, '上午'],
    [12, '正午'],
    [13 + 59 / 60, '正午'],
    [14, '下午'],
    [17 + 29 / 60, '下午'],
    [17.5, '黄昏'],
    [18 + 59 / 60, '黄昏'],
    [19, '蓝调时分'],
    [20.5, '夜晚'],
    [21, '夜晚'],
    [22.5, '深夜'],
    [23 + 59 / 60, '深夜'],
    // 越界 / 负值回绕边界样本
    [-0.5, '深夜'],
    [24 + 11 + 59 / 60, '上午'],
  ];
  for (const [hour, expected] of cases) {
    assert.equal(resolveTimeOfDayPhase(hour), expected, `resolveTimeOfDayPhase(${formatClockHour(hour)})`);
    const sample = sampleTimeOfDay(hour, 'clear', resolveCityLighting);
    assert.equal(sample.phase, expected, `sampleTimeOfDay(${formatClockHour(hour)}).phase`);
  }

  // 11:59 严禁显示清晨，且 8.5->12 光照插值保持原样不受文案分段影响
  const lateMorning = 11 + 59 / 60;
  const sample = sampleTimeOfDay(lateMorning, 'clear', resolveCityLighting);
  assert.notEqual(sample.phase, '清晨');
  assert.equal(sample.phase, '上午');
  const weight = smooth((lateMorning - 8.5) / (12 - 8.5));
  const morningLight = resolveCityLighting('morning', 'clear');
  const dayLight = resolveCityLighting('day', 'clear');
  const expectedTop = new Color(morningLight.top).lerp(new Color(dayLight.top), weight);
  assert.ok(Math.abs(sample.palette.top.r - expectedTop.r) < 1e-9);
  assert.ok(Math.abs(sample.palette.azimuthDeg - MathUtils.lerp(113, 168, weight)) < 1e-9);
  assert.ok(Math.abs(sample.palette.elevationDeg - MathUtils.lerp(32, 68, weight)) < 1e-9);
});

test('WP4.2 繁简统一：繁体保留搜索别名，仅显示简体，不删词库', () => {
  assert.equal(toSimplifiedZh('米粉一條街'), '米粉一条街');
  assert.equal(toSimplifiedZh('孫中山雕像'), '孙中山雕像');
  assert.equal(toSimplifiedZh('長沙廣場車站'), '长沙广场车站');
  assert.equal(toSimplifiedZh('五一广场'), '五一广场');
  assert.equal(toSimplifiedZh('博物館'), '博物馆');

  // TRADITIONAL_TO_SIMPLIFIED_MAP 不得存在重复键（防 esbuild duplicate-object-key 警告）
  const commercialSrc = readFileSync(new URL('../src/changsha-commercial-districts.mjs', import.meta.url), 'utf8');
  const mapBlock = commercialSrc.match(/const TRADITIONAL_TO_SIMPLIFIED_MAP\s*=\s*Object\.freeze\(\{([\s\S]*?)\}\);/);
  assert.ok(mapBlock, '应能提取 TRADITIONAL_TO_SIMPLIFIED_MAP 字面量');
  const mapKeys = [...mapBlock[1].matchAll(/([一-鿿]+)\s*:/g)].map(m => m[1]);
  assert.equal(new Set(mapKeys).size, mapKeys.length, '繁简映射表不应包含重复对象键');

  const wuyi = CHANGSHA_COMMERCIAL_DISTRICTS.find(d => d.id === 'wuyi-huangxing');
  assert.ok(wuyi, 'wuyi-huangxing district exists');
  assert.ok(wuyi.anchorMatchKeywords.secondary.includes('米粉一条街'), 'simplified keyword kept');
  assert.ok(wuyi.anchorMatchKeywords.searchAliases.includes('米粉一條街'), 'traditional search alias preserved');
  assert.ok(!wuyi.anchorMatchKeywords.secondary.includes('米粉一條街'), 'display keyword list uses simplified');

  // 繁体真实输入 POI 既能被商圈命中，展示名称又自动归一为简体
  const aligned = alignRealDistrictAndMallPois({
    pois: [
      { id: 'trad-noodle', name: '米粉一條街', category: '小吃', district: '芙蓉區', world: { x: 100, z: -20 } },
    ],
  });
  const matchedDistrict = aligned.districts.find(d => d.id === 'wuyi-huangxing');
  assert.equal(matchedDistrict.anchorPoi?.name, '米粉一条街');
  assert.equal(matchedDistrict.representativePois[0]?.name, '米粉一条街');
  assert.equal(matchedDistrict.representativePois[0]?.district, '芙蓉区');

  // 地图中文显示名强制简体
  setLocale('zh-CN');
  assert.equal(formatMapDisplayName('米粉一條街', 'zh-CN'), '米粉一条街');
  assert.equal(formatMapDisplayName('孫中山雕像', 'zh-CN'), '孙中山雕像');
});

test('WP4.3 捏人首步文案三端同步、窄屏顶栏分行零重叠与发型末项滚动聚焦', () => {
  assert.match(indexHtml, /id="character-next"[^>]*>下一步 · 办市民名片<\/button>/);
  assert.match(creatorSrc, /\[next,\s*'下一步 · 办市民名片'\]/);
  assert.match(i18nEnSrc, /"下一步 · 办市民名片":\s*"Next · Create resident card"/);

  // 窄屏顶栏分行规则：标题第 1 行，工具条第 2 行跨全宽折行，零水平/垂直相交
  const narrowBlockIdx = stylesCss.indexOf('@media (max-width: 719px)');
  assert.ok(narrowBlockIdx > 0);
  const narrowBlock = stylesCss.slice(narrowBlockIdx, narrowBlockIdx + 1200);
  assert.match(narrowBlock, /#character-title\s*\{[^}]*grid-row:\s*1/);
  assert.match(narrowBlock, /#character-toolbar\s*\{[^}]*grid-column:\s*1\s*\/\s*-1;[^}]*grid-row:\s*2/);
  assert.match(narrowBlock, /flex-wrap:\s*wrap/);

  // 发型/穿搭横向卡片末尾露边与 scroll-padding-inline
  assert.match(stylesCss, /#character-editor\s+\.workshop-cards\s*\{[^}]*padding:\s*4px\s+24px/);
  assert.match(stylesCss, /#character-editor\s+\.workshop-cards\s*\{[^}]*scroll-padding-inline:/);

  // 实测末项聚焦调用 scrollIntoView
  const nodes = new Map();
  const scrollCalls = [];
  const document = {
    activeElement: null,
    getElementById(id) { return nodes.get(id) ?? makeEl('div', id); },
    createElement: makeEl,
    addEventListener() {},
  };
  function makeEl(tag, id) {
    const events = new Map();
    const el = {
      tagName: tag.toUpperCase(), hidden: false, inert: false, value: '',
      children: [], attrs: new Map(), events, style: { setProperty() {}, removeProperty() {} },
      classList: { contains: () => false, remove() {}, toggle: () => false },
      append(...items) { this.children.push(...items); },
      setAttribute(k, v) { this.attrs.set(k, v); },
      removeAttribute(k) { this.attrs.delete(k); },
      addEventListener(type, fn) { events.set(type, fn); },
      focus() { document.activeElement = this; events.get('focus')?.(); },
      scrollIntoView(opts) { scrollCalls.push({ id: this.id, opts }); },
      getContext() { return null; },
      setPointerCapture() {}, hasPointerCapture() { return false; },
      getBoundingClientRect() { return { left: 0, top: 0, width: 160, height: 160 }; },
      set id(v) { nodes.set(v, this); this._id = v; },
      get id() { return this._id; },
    };
    if (id) el.id = id;
    return el;
  }
  document.getElementById('character-editor').hidden = true;
  const controller = bindCharacterCreator({
    document,
    getAppearance: () => DEFAULT_PLAYER_APPEARANCE,
    onConfirm() {},
    previewFactory: () => ({ setAppearance() {}, setView() {}, setAngle() {}, setAction() {}, resize() {}, dispose() {} }),
    observeSize: () => ({ observe() {}, disconnect() {} }),
  });
  controller.open({ enter: true });
  const hairIds = [...nodes.keys()].filter(k => /^character-hairStyle-\d+$/.test(k));
  assert.ok(hairIds.length >= 10, 'hair styles created');
  const lastHairId = hairIds.at(-1);
  nodes.get(lastHairId).focus();
  assert.ok(
    scrollCalls.some(c => c.id === lastHairId && c.opts?.inline === 'nearest'),
    'focusing last hair option scrolls it into view',
  );
  controller.close({ restoreFocus: false });
});

test('WP4.4 手机应用容器 min-height:0 独立滚动留安全区、设置/打车统一触控态与图标禁用区分', () => {
  assert.match(stylesCss, /#phone-app-view\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;[^}]*min-height:\s*0;[^}]*overflow:\s*hidden;/);
  assert.match(stylesCss, /#phone-app-content\s*\{[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;[^}]*env\(safe-area-inset-bottom/);
  assert.match(stylesCss, /\.phone-home\s+button:disabled\s+\.phone-app-icon\s*\{[^}]*grayscale/);
  assert.match(stylesCss, /#phone-app-content\s*>\s*section\s+button,\s*#phone-app-content\s+\[data-taxi-map\],\s*#settings-panel\s+button:not\(\.close\)\s*\{[^}]*min-height:\s*44px;/);
  assert.match(stylesCss, /#phone-app-content\s+\[data-taxi-map\]\s*\{[^}]*margin-bottom:\s*max\(/);
});

test('WP4.5 城市地图默认聚合、搜索标签零互压零图标压字、统一拾取矩形与点簇展开', () => {
  const width = 390;
  const height = 520;
  const realMapped = realPois.records.filter(p => p.world && Number.isFinite(p.world.x) && Number.isFinite(p.world.z));
  assert.ok(realMapped.length > 20, 'real pois fixture loaded');

  // 1) 默认低缩放聚合：图标/徽标互不重叠且产生点簇
  const lowScale = 0.012;
  const xyLow = mapProjection(0, 0, lowScale, width, height);
  const playerRect = { x: width / 2 - 14, y: height / 2 - 14, width: 76, height: 28 };
  const protectedRects = [playerRect];
  const lowResult = layoutCityMapPlaces(realMapped, {
    project: xyLow,
    width,
    height,
    scale: lowScale,
    protectedRects,
    searchActive: false,
    locale: 'zh-CN',
  });
  assert.ok(lowResult.markers.length > 0, 'places laid out at low zoom');
  assert.ok(lowResult.markers.some(m => m.places.length > 1), 'default low zoom clusters nearby places');
  assert.ok(clusterScreenDistanceForScale(lowScale) > clusterScreenDistanceForScale(lowScale, { searchActive: true }));

  // 检查任意两个可见图标/徽标之间、以及与玩家保护区之间零重叠
  for (let i = 0; i < lowResult.markers.length; i++) {
    const a = lowResult.markers[i];
    assert.equal(rectsOverlap(a.iconRect, playerRect, 0), false, 'icon must not overlap player rect');
    if (a.badgeRect) assert.equal(rectsOverlap(a.badgeRect, playerRect, 0), false, 'badge must not overlap player rect');
    for (let j = i + 1; j < lowResult.markers.length; j++) {
      const b = lowResult.markers[j];
      assert.equal(rectsOverlap(a.iconRect, b.iconRect, 0), false, `icons ${i} and ${j} must not overlap`);
      if (a.badgeRect) assert.equal(rectsOverlap(a.badgeRect, b.iconRect, 0), false);
      if (b.badgeRect) assert.equal(rectsOverlap(a.iconRect, b.badgeRect, 0), false);
    }
  }

  // 低缩放点簇展开行为：分散点簇 -> zoom 放大；同址点簇 -> picker
  const spreadCluster = {
    places: [
      { id: 'a', world: { x: 0, z: 0 } },
      { id: 'b', world: { x: 120, z: 80 } },
    ],
  };
  const zoomed = expandClusterView(spreadCluster, { cx: 0, cz: 0, scale: 0.012 }, { width, height });
  assert.equal(zoomed.action, 'zoom');
  assert.ok(zoomed.scale > 0.012);
  const sameSpotCluster = {
    places: [
      { id: 's1', world: { x: 10, z: 10 } },
      { id: 's2', world: { x: 12, z: 11 } },
    ],
  };
  const picked = expandClusterView(sameSpotCluster, { cx: 10, cz: 10, scale: 0.012 }, { width, height });
  assert.equal(picked.action, 'picker');
  assert.equal(picked.places.length, 2);

  // 2) 搜索态（含繁体名称 + 密集搜索命中 + 临时取货目标）：标签互压 = 0、图标压字 = 0、简体显示、逐个点击选中正确
  const denseSearchPlaces = [
    { id: 'pickup-temp', name: '取货点 · 米粉一條街', world: { x: 0, z: 0 }, isTemporaryTarget: true },
    { id: 'fish-1', name: '湘江钓鱼点北', world: { x: 550, z: 120 } },
    { id: 'fish-2', name: '湘江钓鱼点南', world: { x: 950, z: 1600 } },
    { id: 'fish-3', name: '橘子洲钓鱼台', world: { x: -900, z: 420 } },
    { id: 'fish-4', name: '杜甫江阁亲水台', world: { x: 1400, z: -380 } },
    { id: 'trad-statue', name: '孫中山雕像', world: { x: -1300, z: -720 } },
  ];
  const searchScale = 0.04;
  const xySearch = mapProjection(0, 0, searchScale, width, height);
  const searchProtected = [{ x: 10, y: 10, width: 90, height: 24 }];
  const searchResult = layoutCityMapPlaces(denseSearchPlaces, {
    project: xySearch,
    width,
    height,
    scale: searchScale,
    protectedRects: searchProtected,
    searchActive: true,
    locale: 'zh-CN',
  });

  const visibleLabels = searchResult.markers.filter(m => m.labelRect);
  assert.ok(visibleLabels.length >= 4, 'search hits render visible labels');

  // 全部标签简体显示（无繁体“條”“孫”）
  for (const m of visibleLabels) {
    assert.doesNotMatch(m.labelText, /[條孫]/, `label must be simplified Chinese: ${m.labelText}`);
  }
  const tempMarker = searchResult.markers.find(m => m.isTemporary);
  assert.ok(tempMarker, 'temporary pickup target preserved');
  assert.equal(tempMarker.labelText, '取货点 · 米粉一条街');

  // 零标签互压 + 零图标压字 + 零徽标压字
  for (let i = 0; i < searchResult.markers.length; i++) {
    const a = searchResult.markers[i];
    if (a.labelRect) {
      assert.equal(rectsOverlap(a.labelRect, searchProtected[0], 0), false);
    }
    for (let j = 0; j < searchResult.markers.length; j++) {
      const b = searchResult.markers[j];
      if (a.labelRect && b.iconRect) {
        assert.equal(rectsOverlap(a.labelRect, b.iconRect, 0), false, `label ${i} must not overlap icon ${j}`);
      }
      if (a.labelRect && b.badgeRect) {
        assert.equal(rectsOverlap(a.labelRect, b.badgeRect, 0), false, `label ${i} must not overlap badge ${j}`);
      }
      if (i < j && a.labelRect && b.labelRect) {
        assert.equal(rectsOverlap(a.labelRect, b.labelRect, 0), false, `label ${i} and label ${j} must not overlap`);
      }
    }
  }

  // 绘制与拾取共用最终矩形：逐个点击图标中心和标签中心均选中自身
  for (const m of searchResult.markers) {
    const ix = m.iconRect.x + m.iconRect.width / 2;
    const iy = m.iconRect.y + m.iconRect.height / 2;
    const hitIcon = pickCityMapMarker(searchResult.markers, ix, iy);
    assert.equal(hitIcon, m, `clicking icon center picks ${m.places[0].id}`);
    if (m.labelRect) {
      const lx = m.labelRect.x + m.labelRect.width / 2;
      const ly = m.labelRect.y + m.labelRect.height / 2;
      const hitLabel = pickCityMapMarker(searchResult.markers, lx, ly);
      assert.equal(hitLabel, m, `clicking label center picks ${m.places[0].id}`);
    }
  }
});

test('WP4.6 地图控制器端到端：缩放、拖动、触摸命中、搜索与清空回归默认聚合', () => {
  const prevDoc = globalThis.document;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCancel = globalThis.cancelAnimationFrame;
  const prevDpr = globalThis.devicePixelRatio;

  const drawnTexts = [];
  function makeCtx() {
    return {
      fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: '', textBaseline: '',
      setTransform() {}, fillRect() {}, strokeRect() {}, rect() {}, clip() {}, beginPath() {}, closePath() {},
      moveTo() {}, lineTo() {}, quadraticCurveTo() {}, arc() {}, fill() {}, stroke() {},
      setLineDash() {}, save() {}, restore() {}, translate() {}, rotate() {}, drawImage() {},
      strokeText() {},
      fillText(text) { drawnTexts.push(String(text)); },
      measureText(s) { return { width: String(s).length * 9 }; },
    };
  }

  const host = { children: [], querySelector: () => null, appendChild(c) { this.children.push(c); return c; } };
  const scaleEl = { textContent: '' };
  const searchInput = { value: '钓鱼' };
  const canvas = {
    width: 390, height: 520, parentElement: host,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 520 }),
    getContext: () => makeCtx(),
  };
  const rafs = [];
  globalThis.devicePixelRatio = 1;
  globalThis.requestAnimationFrame = cb => { rafs.push(cb); return rafs.length; };
  globalThis.cancelAnimationFrame = () => {};
  globalThis.document = {
    hidden: false,
    createElement(tag) {
      if (tag === 'canvas') return { width: 0, height: 0, getContext: () => makeCtx() };
      return {
        id: '', className: '', hidden: false, dataset: {}, children: [], textContent: '',
        setAttribute() {}, replaceChildren() {},
      };
    },
  };

  try {
    const basePlaces = [
      { id: 'f1', name: '湘江钓鱼点A', district: '天心区', world: { x: 400, z: 300 } },
      { id: 'f2', name: '湘江钓鱼点B', district: '天心区', world: { x: 2400, z: 1800 } },
      { id: 'n1', name: '米粉一條街', district: '芙蓉区', world: { x: 520, z: 360 } },
      { id: 'n2', name: '坡子街小吃', district: '天心区', world: { x: 680, z: 450 } },
    ];
    const ui = {
      $: id => {
        if (id === 'city-map') return canvas;
        if (id === 'map-scale') return scaleEl;
        if (id === 'poi-search') return searchInput;
        return null;
      },
      mapView: { cx: 1000, cz: 800, scale: 0.015 },
      undergroundMapFocus: { sync: () => false, markFocused() {} },
      visible: id => id === 'map-panel',
      appSuspended: false,
      mapData: { bounds: { minX: -4000, maxX: 4000, minZ: -4000, maxZ: 4000 }, boundary: [], water: [], roads: [] },
      manifest: { bounds: { minX: -4000, maxX: 4000, minZ: -4000, maxZ: 4000 } },
      world: {
        getPublicElevatedAreaMap: () => [],
        getScenicRoutes: () => [],
        getMapPose: () => ({ x: -3000, z: -3000, yaw: 0 }),
      },
      trail: { points: () => [] },
      journey: { exploration: { current: () => null } },
      selectedPoi: null,
      mapMarkers: [],
      filteredPois: () => (searchInput.value ? basePlaces.filter(p => p.name.includes(searchInput.value)) : basePlaces),
    };

    const map = createMapController(ui);

    // 1) 搜索态绘制：保留搜索命中且显示标签
    map.drawMap();
    while (rafs.length) rafs.shift()();
    const searchPlaceMarkers = ui.mapMarkers.filter(m => m.places?.length);
    assert.ok(searchPlaceMarkers.length >= 2, 'search hits rendered individually');
    assert.ok(drawnTexts.includes('湘江钓鱼点A'));

    // 2) 清空搜索 -> 回到低缩放默认聚合态，且不出现繁体“條”
    drawnTexts.length = 0;
    searchInput.value = '';
    map.drawMap();
    while (rafs.length) rafs.shift()();
    const defaultPlaceMarkers = ui.mapMarkers.filter(m => m.places?.length);
    assert.ok(defaultPlaceMarkers.some(m => m.places.length > 1), 'clearing search restores default clustering');
    assert.ok(drawnTexts.every(txt => !txt.includes('條')), 'no traditional characters drawn');

    // 3) 拖动平移 + 放大缩放后重新绘制并触摸命中单点
    ui.mapView.cx += 20;
    ui.mapView.cz += 10;
    ui.mapView.scale = 0.08;
    map.drawMap();
    while (rafs.length) rafs.shift()();
    const zoomedMarkers = ui.mapMarkers.filter(m => m.places?.length === 1);
    assert.ok(zoomedMarkers.length >= 2, 'zooming in unpacks clusters into individual markers');
    const target = zoomedMarkers[0];
    // 触摸偏移 12px（在 44x44 hitRect 内）仍能命中
    const touchHit = map.pickMarker(
      ui.mapMarkers,
      target.iconRect.x + target.iconRect.width / 2 + 10,
      target.iconRect.y + target.iconRect.height / 2,
    );
    assert.equal(touchHit, target, 'touch offset inside 44x44 hitRect picks target marker');
  } finally {
    globalThis.document = prevDoc;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.cancelAnimationFrame = prevCancel;
    globalThis.devicePixelRatio = prevDpr;
  }
});
