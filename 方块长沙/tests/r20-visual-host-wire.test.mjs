import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createStreetLife } from '../src/street-life.mjs';
import { resolveFinish } from '../src/r20-finish.mjs';
import { createGameHud, filterMinimapPois } from '../src/game-hud.mjs';
import { streetLifePlacesForMap } from '../src/city-experience.mjs';

const catalog = JSON.parse(readFileSync(new URL('../data/street-life.json', import.meta.url), 'utf8'));

function createMockCanvas() {
  const ops = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    setTransform() {},
    drawImage() {},
    fillRect(...a) { ops.push(['fillRect', ...a]); },
    strokeRect(...a) { ops.push(['strokeRect', ...a]); },
    fillText(...a) { ops.push(['fillText', ...a]); },
    measureText(s) { return { width: String(s ?? '').length * 7 }; },
    save() { ops.push(['save']); },
    restore() { ops.push(['restore']); },
    translate(...a) { ops.push(['translate', ...a]); },
    rotate(...a) { ops.push(['rotate', ...a]); },
    beginPath() { ops.push(['beginPath']); },
    closePath() { ops.push(['closePath']); },
    moveTo(...a) { ops.push(['moveTo', ...a]); },
    lineTo(...a) { ops.push(['lineTo', ...a]); },
    arc(...a) { ops.push(['arc', ...a]); },
    rect(...a) { ops.push(['rect', ...a]); },
    clip() { ops.push(['clip']); },
    fill(...a) { ops.push(['fill', ctx.fillStyle, ...a]); },
    stroke() { ops.push(['stroke', ctx.strokeStyle]); },
  };
  return {
    width: 0,
    height: 0,
    getContext() { return ctx; },
    _ops: ops,
    _ctx: ctx,
  };
}

function collectMeshesAndLights(root) {
  const meshes = [];
  const lights = [];
  const anchors = [];
  root.traverse(obj => {
    if (obj.isMesh) meshes.push(obj);
    if (obj.isLight || obj.isPointLight) lights.push(obj);
    if (obj.userData?.effectAnchor || obj.userData?.glbSlot || obj.userData?.seatAnchor) anchors.push(obj);
  });
  return { meshes, lights, anchors };
}

function hasFinishTuple(attr, expected, eps = 1e-5) {
  for (let i = 0; i < attr.count; i++) {
    if (
      Math.abs(attr.getX(i) - expected[0]) < eps
      && Math.abs(attr.getY(i) - expected[1]) < eps
      && Math.abs(attr.getZ(i) - expected[2]) < eps
      && Math.abs(attr.getW(i) - expected[3]) < eps
    ) return true;
  }
  return false;
}

test('V1-V4 host wiring in createStreetLife mounts tea, tofu, noodles and docks with resolveFinish and 0 PointLight', () => {
  const street = createStreetLife(catalog, { createCanvas: createMockCanvas });
  const tea = catalog.spots.find(s => s.kind === 'tea');
  const tofu = catalog.spots.find(s => s.kind === 'tofu');
  const noodles = catalog.spots.find(s => s.kind === 'noodles');
  const bike = catalog.spots.find(s => s.kind === 'bike-dock');
  const scooter = catalog.spots.find(s => s.kind === 'scooter-dock');
  assert.ok(tea && tofu && noodles && bike && scooter);

  const entry = { key: 'host-wire-all', originX: 0, originZ: 0, group: new THREE.Group() };
  const root = street.mountChunk(entry, [
    { spot: tea, y: 0 },
    { spot: tofu, y: 0 },
    { spot: noodles, y: 0 },
    { spot: bike, y: 0 },
    { spot: scooter, y: 0 },
  ]);
  assert.ok(root);

  const { meshes, lights, anchors } = collectMeshesAndLights(entry.group);
  assert.equal(meshes.length, 1, 'all street spots in a chunk must batch into a single Mesh');
  assert.equal(lights.length, 0, 'must create zero PointLight or Light instances');

  const finishAttr = meshes[0].geometry.getAttribute('surfaceFinish');
  assert.ok(finishAttr && finishAttr.itemSize === 4);
  assert.ok(hasFinishTuple(finishAttr, resolveFinish('metal')), 'V1/V2/V3 metal roughness 0.36 present');
  assert.ok(hasFinishTuple(finishAttr, resolveFinish('paint')), 'V1 paint roughness 0.55 present');
  assert.ok(hasFinishTuple(finishAttr, resolveFinish('wood')), 'V2 wood roughness 0.85 present');
  assert.ok(hasFinishTuple(finishAttr, resolveFinish('strip')), 'V1 eaves warm strip 0.42x present');
  assert.ok(hasFinishTuple(finishAttr, resolveFinish('stove')), 'V2 stove inner rim 0.24x present');
  assert.ok(hasFinishTuple(finishAttr, resolveFinish(undefined, true)), 'legacy glow 1.0x preserved');

  // Steam anchors preserved for tofu & noodles
  const steamAnchors = anchors.filter(a => a.userData?.effectAnchor === 'steam');
  assert.equal(steamAnchors.length, 2);

  // Day/night glow switch works without adding any PointLight
  const shaderMock = {
    uniforms: {},
    vertexShader: '#include <begin_vertex>',
    fragmentShader: '#include <roughnessmap_fragment>\n#include <emissivemap_fragment>',
  };
  meshes[0].material.onBeforeCompile(shaderMock);
  street.setGlow(0);
  assert.equal(shaderMock.uniforms.streetSignGlow.value, 0);
  street.setGlow(1);
  assert.equal(shaderMock.uniforms.streetSignGlow.value, 1);
  assert.equal(collectMeshesAndLights(entry.group).lights.length, 0);

  // Chunk release & dispose cleanup without leak
  assert.equal(street.getStreetLifeSpots().length, 5);
  assert.equal(street.releaseChunk('host-wire-all'), true);
  assert.equal(street.getStreetLifeSpots().length, 0);
  assert.equal(street.getStoolAnchors().length, 0);
  assert.equal(street.releaseChunk('host-wire-all'), false);

  street.dispose();
  const afterDispose = street.mountChunk({ key: 'after-dispose', originX: 0, originZ: 0, group: new THREE.Group() }, [{ spot: tea, y: 0 }]);
  assert.equal(afterDispose, null);
});

test('V7 host wiring in createGameHud merges getStreetMiniPlaces on surface, paints typed icons, and keeps underground clean', () => {
  const miniCanvas = createMockCanvas();
  const baseCanvas = createMockCanvas();
  let createCanvasCount = 0;
  const elements = new Map();
  const makeEl = id => ({
    id,
    hidden: false,
    textContent: '',
    innerHTML: '',
    style: { setProperty() {}, removeProperty() {} },
    dataset: {},
    classList: { toggle() {}, add() {}, remove() {} },
    addEventListener() {},
    removeEventListener() {},
    setAttribute() {},
    removeAttribute() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getBoundingClientRect() { return { width: 180, height: 180 }; },
  });
  elements.set('mini-map', miniCanvas);
  elements.set('phone-live-map', createMockCanvas());

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevDpr = globalThis.devicePixelRatio;
  miniCanvas.clientWidth = 180;
  miniCanvas.clientHeight = 180;
  globalThis.devicePixelRatio = 1;
  globalThis.document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, makeEl(id));
      return elements.get(id);
    },
    createElement(tag) {
      if (tag === 'canvas') {
        createCanvasCount += 1;
        return baseCanvas;
      }
      return makeEl(`created-${tag}`);
    },
    documentElement: { dataset: {}, style: { setProperty() {}, removeProperty() {} } },
  };
  globalThis.window = {
    devicePixelRatio: 1,
    innerWidth: 1280,
    innerHeight: 720,
    matchMedia: () => ({ matches: false }),
    getComputedStyle: () => ({ getPropertyValue: name => name === '--ui-font' ? 'sans-serif' : '' }),
  };
  globalThis.document.defaultView = globalThis.window;

  try {
    const streetPlaces = streetLifePlacesForMap(catalog);
    const teaPlace = streetPlaces.find(p => p.serviceCapabilities?.includes('tea'));
    const snackPlace = streetPlaces.find(p => p.serviceCapabilities?.includes('snack'));
    const bikePlace = streetPlaces.find(p => p.vehicleKind === 'shared-bike');
    const scooterPlace = streetPlaces.find(p => p.vehicleKind === 'shared-ebike');
    const fishPlace = streetPlaces.find(p => p.serviceCapabilities?.includes('fishing'));
    assert.ok(teaPlace && snackPlace && bikePlace && scooterPlace && fishPlace);

    // Place a synthetic cluster of all 5 real street types around origin (0, 0) well spaced (>28px apart)
    const testStreetPlaces = [
      { ...teaPlace, id: 'street:test-tea', streetAnchorId: 'base-tea', world: { x: 85, z: -75 } },
      { ...snackPlace, id: 'street:test-snack', streetAnchorId: 'test-snack', world: { x: -85, z: -75 } },
      { ...bikePlace, id: 'street:test-bike', streetAnchorId: 'test-bike', world: { x: 85, z: 75 } },
      { ...scooterPlace, id: 'street:test-scooter', streetAnchorId: 'test-scooter', world: { x: -85, z: 75 } },
      { ...fishPlace, id: 'street:test-fish', streetAnchorId: 'test-fish', world: { x: 0, z: -115 } },
    ];
    const basePois = [
      { id: 'base-tea', name: '五一茶亭', world: { x: 85, z: -75 } },
    ];
    const discoveries = { 'base-tea': { id: 'base-tea', name: '五一茶亭' } };
    let undergroundState = null;

    const hud = createGameHud({
      world: {
        getLocalMapRevision: () => 1,
        getLocalMap: () => ({ water: [], areas: [], roads: [], buildings: [] }),
        getWuyiUndergroundMap: () => undergroundState,
        getState: () => ({ x: 0, z: 0, yaw: 0, distanceWalked: 0 }),
        getStreetToyState: () => ({}),
      },
      pois: basePois,
      getJourney: () => ({
        observeDistance() {},
        snapshot: () => ({
          discoveries,
          photos: {},
          photoStamps: [],
          encounters: {},
          distance: 0,
          distanceRidden: 0,
          trackedTarget: null,
          explorationV1: { active: false },
        }),
        exploration: { current: () => null },
      }),
      experience: {
        nearby: () => [],
        tracked: () => null,
      },
      onTrack() {},
      onPhoto() {},
      getStreetMiniPlaces: () => testStreetPlaces,
    });

    // Surface render: all 5 typed icons should draw circular badges (arc radius 5.5) + vector strokes
    hud.update({ x: 0, z: 0, yaw: 0, distanceWalked: 0, place: '五一广场' });
    const badgeArcs = miniCanvas._ops.filter(op => op[0] === 'arc' && op[3] === 5.5);
    assert.equal(badgeArcs.length, 5, 'all 5 street types (tea, snack, bike, scooter, fishing) must render typed circular badges');
    const discoveredFills = miniCanvas._ops.filter(op => op[0] === 'fill' && op[1] === '#f3cb68');
    const undiscoveredFills = miniCanvas._ops.filter(op => op[0] === 'fill' && op[1] === '#f5edda');
    assert.ok(discoveredFills.length >= 1, 'deduped base-tea keeps discovered gold fill');
    assert.ok(undiscoveredFills.length >= 4, 'undiscovered street places use cream fill');
    assert.deepEqual(Object.keys(discoveries), ['base-tea'], 'street merge must not mutate discoveries');

    // Underground render: street places must NOT be merged
    miniCanvas._ops.length = 0;
    undergroundState = {
      active: true,
      level: 'B1',
      spaceId: 'wuyi-b1',
      bounds: { minX: -120, maxX: 120, minZ: -120, maxZ: 120 },
      passages: [{ polygon: [[-40, -40], [40, -40], [40, 40], [-40, 40]] }],
      exits: [],
    };
    hud.update({ x: 1, z: 0, yaw: 0, distanceWalked: 1, place: '五一地下' });
    const undergroundBadgeArcs = miniCanvas._ops.filter(op => op[0] === 'arc' && op[3] === 5.5);
    assert.equal(undergroundBadgeArcs.length, 0, 'underground must not merge surface street places');

    hud.dispose();
    assert.ok(createCanvasCount >= 1);
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    if (prevDpr === undefined) delete globalThis.devicePixelRatio;
    else globalThis.devicePixelRatio = prevDpr;
  }
});

test('filterMinimapPois avoids goalPoint, avoidRects, and route segments while preserving default behavior', () => {
  const pois = [
    { id: 'at-goal', world: { x: 50, z: 50 } },
    { id: 'on-route', world: { x: 90, z: 50 } },
    { id: 'clear', world: { x: 130, z: 130 } },
  ];
  const project = (x, z) => [x, z];
  const withoutAvoid = filterMinimapPois(pois, { project, size: 180, trackedId: 'at-goal' });
  assert.equal(withoutAvoid.length, 3);

  const withAvoid = filterMinimapPois(pois, {
    project,
    size: 180,
    trackedId: 'at-goal',
    goalPoint: [50, 50],
    avoidSegments: [[[80, 50], [100, 50]]],
  });
  assert.deepEqual(withAvoid.map(i => i.poi.id), ['clear']);
});
