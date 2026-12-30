import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as THREE from 'three';
import { scheduleAppBoot } from '../src/home-shell.mjs';

test('a failed module fetch gets one automatic reload and a usable manual fallback', async () => {
  const store = new Map();
  let reloads = 0, retry;
  const win = {
    location: {reload: () => { reloads++; }},
    sessionStorage: {getItem: k => store.get(k), setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k)},
  };
  const start = {disabled: true, addEventListener: (_, fn) => { retry = fn; }};
  const doc = {getElementById: id => id === 'start-button' ? start : null};
  const boot = importFn => scheduleAppBoot({win, doc, appEntry: './src/app.mjs', importFn}).promise();
  const failed = () => { throw new TypeError('Failed to fetch dynamically imported module: app.mjs'); };
  await assert.rejects(boot(failed), TypeError);
  await assert.rejects(boot(failed), TypeError);
  assert.equal(reloads, 1);
  assert.equal(start.disabled, false);
  retry({stopImmediatePropagation() {}});
  assert.equal(reloads, 2);
  await boot(() => ({}));
  assert.equal(store.size, 0);
  await assert.rejects(boot(() => { throw new TypeError('unrelated'); }), /unrelated/);
  assert.equal(reloads, 2);
  win.sessionStorage.getItem = () => { throw new Error('unavailable'); };
  await assert.rejects(boot(failed), TypeError);
  assert.equal(reloads, 2);
});

import {
  CHIME_NOTES,
  DIALECT_ENTRIES,
  SPINNER_SLICES,
  createSpinnerState,
  createWindChimeState,
  getDialectEntries,
  getSpinnerSlices,
  pickDialectSlip,
  pluckWindChime,
  spinToyWheel,
  stepToyWheel,
  stepWindChime,
  summarizeHomeToys,
} from '../src/home-toys.mjs';
import {
  ORANGE_TIP_LOCALITY,
  assembleOrangeTipLocality,
  isOrangeTipLocality,
  orangeTipLocality,
} from '../src/orange-tip-locality.mjs';
import {
  ENV_SKY_FRAGMENT_SHADER,
  SKY_VERTEX_SHADER,
  VISIBLE_SKY_FRAGMENT_SHADER,
  VISIBLE_SKY_VERTEX_SHADER,
  YUELU_SKYLINE,
  sampleCitySkyGLSL,
} from '../src/sky-dome.mjs';
import { instanceFacadeRelief, reliefSamples } from '../src/facade-relief-instances.mjs';
import { createWorldDebug, exposeWorldDebug } from '../src/world-debug.mjs';
import { bindHomeMenu } from '../src/home-menu.mjs';
import { bindHomeGallery } from '../src/home-gallery.mjs';
import { mountServerPanel } from '../src/server-panel.mjs';
import { entryInvitation } from '../src/entry-intent.mjs';
import { setLocale } from '../src/i18n.mjs';

function createMiniDom() {
  const byId = new Map();
  class MiniEvent {
    constructor(type) {
      this.type = type;
      this.defaultPrevented = false;
      this.isTrusted = true;
    }
    preventDefault() {
      this.defaultPrevented = true;
    }
  }
  class MiniElement {
    constructor(tagName) {
      this.tagName = String(tagName).toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attributes = new Map();
      this.listeners = new Map();
      this.dataset = {};
      this.style = {};
      this.options = [];
      this._id = '';
      this._textContent = '';
      this.value = '';
      this.hidden = false;
      this.disabled = false;
      this.inert = false;
      this.open = false;
      this.readOnly = false;
      this.className = '';
      this.type = '';
      this.paused = true;
      this.focused = false;
      this.selected = false;
      this.onclick = null;
      this.onchange = null;
      this.poster = '';
      this.src = '';
      this.ownerDocument = null;
    }
    set id(val) {
      if (this._id) byId.delete(this._id);
      this._id = String(val);
      if (this._id) byId.set(this._id, this);
    }
    get id() {
      return this._id;
    }
    set textContent(val) {
      this._textContent = String(val ?? '');
    }
    get textContent() {
      return this._textContent;
    }
    setAttribute(name, val) {
      const key = String(name);
      const str = String(val);
      this.attributes.set(key, str);
      if (key === 'id') this.id = str;
      if (key === 'src') this.src = str;
      if (key === 'hidden') this.hidden = true;
    }
    getAttribute(name) {
      if (name === 'src') return this.src || null;
      return this.attributes.get(String(name)) ?? null;
    }
    hasAttribute(name) {
      if (name === 'src') return Boolean(this.src);
      return this.attributes.has(String(name));
    }
    removeAttribute(name) {
      if (name === 'src') this.src = '';
      this.attributes.delete(String(name));
    }
    append(...nodes) {
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue;
        node.parentNode = this;
        this.children.push(node);
      }
    }
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    }
    add(option) {
      this.options.push(option);
      this.append(option);
      if (this.options.length === 1) this.value = option.value;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(event) {
      for (const fn of this.listeners.get(event.type) ?? []) fn(event);
      if (event.type === 'click' && typeof this.onclick === 'function') this.onclick(event);
      return !event.defaultPrevented;
    }
    click() {
      this.dispatchEvent(new MiniEvent('click'));
    }
    focus() {
      this.focused = true;
    }
    select() {
      this.selected = true;
    }
    play() {
      this.paused = false;
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
    }
    load() {}
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    }
    querySelectorAll(selector) {
      const results = [];
      const match = el => {
        if (selector.startsWith('.')) {
          const cls = selector.slice(1).split(':')[0];
          const classes = (el.className || '').split(/\s+/);
          if (!classes.includes(cls)) return false;
          if (selector.includes(':not([hidden])') && el.hidden) return false;
          return true;
        }
        if (selector.startsWith('#')) {
          const id = selector.slice(1).split(':')[0];
          if (el.id !== id) return false;
          if (selector.includes(':not([hidden])') && el.hidden) return false;
          return true;
        }
        if (selector === 'dialog[open]') return el.tagName === 'DIALOG' && el.open;
        return el.tagName === selector.toUpperCase();
      };
      const walk = node => {
        for (const child of node.children) {
          if (match(child)) results.push(child);
          walk(child);
        }
      };
      walk(this);
      return results;
    }
  }

  const root = new MiniElement('body');
  const doc = {
    hidden: false,
    body: root,
    listeners: new Map(),
    createElement(tag) {
      const el = new MiniElement(tag);
      el.ownerDocument = doc;
      return el;
    },
    getElementById(id) {
      return byId.get(id) ?? null;
    },
    querySelector(sel) {
      for (const part of sel.split(',')) {
        const found = root.querySelector(part.trim());
        if (found) return found;
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      for (const part of sel.split(',')) {
        out.push(...root.querySelectorAll(part.trim()));
      }
      return out;
    },
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      for (const fn of this.listeners.get(event.type) ?? []) fn(event);
    },
  };
  root.ownerDocument = doc;
  return { doc, root, MiniElement, MiniEvent };
}

function withGlobals(overrides, fn) {
  const prev = new Map();
  for (const [key, value] of Object.entries(overrides)) {
    prev.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const restore = () => {
    for (const [key, desc] of prev.entries()) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else delete globalThis[key];
    }
  };
  try {
    const res = fn();
    if (res && typeof res.then === 'function') {
      return res.finally(restore);
    }
    restore();
    return res;
  } catch (err) {
    restore();
    throw err;
  }
}

test('home-toys: dialect slips, wind chime damping, and spinner physics work deterministically', () => {
  assert.ok(Object.isFrozen(DIALECT_ENTRIES));
  assert.equal(getDialectEntries(), DIALECT_ENTRIES);
  assert.equal(pickDialectSlip(0).id, DIALECT_ENTRIES[0].id);
  assert.equal(pickDialectSlip(-3).id, DIALECT_ENTRIES[3 % DIALECT_ENTRIES.length].id);
  assert.equal(pickDialectSlip(new Date(2026, 11, 17)).id, pickDialectSlip(new Date(2026, 11, 17)).id);
  assert.equal(pickDialectSlip('wuyi-square').id, pickDialectSlip('wuyi-square').id);

  let chime = createWindChimeState({ cooldownMs: 200 });
  assert.equal(chime.chimeCount, 0);
  assert.equal(chime.activeNote, null);

  chime = pluckWindChime(chime, 0.8, 1000);
  assert.equal(chime.chimeCount, 1);
  assert.equal(chime.activeNote, CHIME_NOTES[0]);
  assert.ok(Math.abs(chime.sway) > 0 && Math.abs(chime.velocity) > 0);

  // Within cooldown: sway/velocity updates, chimeCount and note stay locked
  const duringCooldown = pluckWindChime(chime, 0.5, 1100);
  assert.equal(duringCooldown.chimeCount, 1);
  assert.equal(duringCooldown.activeNote, CHIME_NOTES[0]);

  // Invalid dt leaves state unchanged
  assert.equal(stepWindChime(chime, NaN), chime);
  assert.equal(stepWindChime(chime, -1), chime);

  let settled = chime;
  for (let i = 0; i < 40; i++) settled = stepWindChime(settled, 0.15);
  assert.equal(settled.sway, 0);
  assert.equal(settled.velocity, 0);
  assert.equal(settled.activeNote, null);

  assert.equal(getSpinnerSlices(), SPINNER_SLICES);
  const customSpinner = createSpinnerState(['  臭豆腐 ', '', '糖油粑粑']);
  assert.deepEqual(customSpinner.slices, ['臭豆腐', '糖油粑粑']);
  assert.equal(createSpinnerState([]).slices.length, SPINNER_SLICES.length);

  let wheel = spinToyWheel(createSpinnerState(), 18, 42);
  assert.equal(wheel.spinning, true);
  assert.equal(wheel.spinCount, 1);
  assert.equal(stepToyWheel(wheel, 0), wheel);

  for (let i = 0; i < 30; i++) wheel = stepToyWheel(wheel, 0.25);
  assert.equal(wheel.spinning, false);
  assert.equal(wheel.velocity, 0);
  assert.ok(wheel.angle >= 0 && wheel.angle < Math.PI * 2);
  assert.ok(SPINNER_SLICES.includes(wheel.selectedSlice));

  const summary = summarizeHomeToys({ chime: settled, spinner: wheel, seedOrDate: 'changsha' });
  assert.equal(summary.dialectId, pickDialectSlip('changsha').id);
  assert.equal(summary.spinCount, 1);
  assert.equal(summary.selectedSlice, wheel.selectedSlice);
});

test('orange-tip-locality: validates owner/roads/pois and assembles heritage group', () => {
  assert.ok(Object.isFrozen(ORANGE_TIP_LOCALITY));
  assert.equal(ORANGE_TIP_LOCALITY.owner, '-5_3');
  assert.equal(isOrangeTipLocality({ shape: 'orange-tip-locality' }), true);
  assert.equal(isOrangeTipLocality({ shape: 'other' }), false);

  const validPois = [{ id: ORANGE_TIP_LOCALITY.poiId, objectId: ORANGE_TIP_LOCALITY.objectId, name: '橘子洲头', world: { x: -4427, z: 3316 } }];
  const validData = { roads: [{ sourceKey: 'way/370432272' }, { id: 1225622617 }] };
  const heightAt = () => 36.5;

  assert.equal(orangeTipLocality({ key: '0_0' }, validData, validPois, heightAt), null);
  assert.equal(orangeTipLocality({ key: '-5_3' }, { roads: [] }, validPois, heightAt), null);
  assert.equal(orangeTipLocality({ key: '-5_3' }, validData, [], heightAt), null);

  const entry = { key: '-5_3', originX: -4480, originZ: 3200, terrain: { size: 256, resolution: 17 } };
  const site = orangeTipLocality(entry, validData, validPois, heightAt);
  assert.ok(site);
  assert.equal(site.estimated, true);
  assert.equal(site.claims.surveyedBuildingFootprint, false);
  assert.equal(site.platform.region.polygon.length, 4);
  assert.ok(site.platform.topY > site.platform.bottomY);
  assert.ok(site.maxY > site.platform.topY);

  const mat = new THREE.MeshBasicMaterial();
  const signMat = new THREE.MeshBasicMaterial();
  const { group, evidence } = assembleOrangeTipLocality(site, entry, {
    material: () => mat,
    signTexture: () => signMat,
    version: 'v-test',
  });
  assert.equal(group.name, 'heritage-orange-tip-locality');
  assert.equal(evidence.components, 6);
  assert.equal(evidence.assemblyVersion, 'v-test');
  assert.equal(entry.heritage.length, 1);
  assert.equal(entry.heritageFootprints.length, 1);

  const entryNoSign = { key: '-5_3', originX: -4480, originZ: 3200 };
  const noSign = assembleOrangeTipLocality(site, entryNoSign, {
    material: () => mat,
    signTexture: null,
    version: 'v-no-sign',
  });
  assert.equal(noSign.evidence.components, 5);
});

test('sky-dome: exports frozen Yuelu skyline points and complete GLSL shaders', () => {
  assert.equal(YUELU_SKYLINE.length, 33);
  for (const pt of YUELU_SKYLINE) {
    assert.ok(Object.isFrozen(pt));
    assert.equal(pt.length, 3);
    assert.ok(pt.every(Number.isFinite));
  }
  assert.match(sampleCitySkyGLSL, /vec3 sampleCitySky\(/);
  assert.match(SKY_VERTEX_SHADER, /vSkyDirection/);
  assert.match(VISIBLE_SKY_VERTEX_SHADER, /gl_Position\.z = gl_Position\.w \* 0\.99999;/);
  assert.match(ENV_SKY_FRAGMENT_SHADER, /#include <colorspace_fragment>/);
  assert.match(VISIBLE_SKY_FRAGMENT_SHADER, /vec2 yueluRidge\(/);
  assert.match(VISIBLE_SKY_FRAGMENT_SHADER, new RegExp(`uRidgePoints\\[${YUELU_SKYLINE.length}\\]`));
});

test('facade-relief-instances: batches eligible relief meshes and skips isolated/shared ones', () => {
  const parent = new THREE.Group();
  const sharedMat = new THREE.MeshBasicMaterial();
  const altMat = new THREE.MeshBasicMaterial();
  const unitGeo = new THREE.BoxGeometry(1, 1, 1);

  const makeRelief = (mat, extra = {}) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.4, 0.1), mat);
    mesh.userData.facadeRelief = true;
    Object.assign(mesh.userData, extra);
    mesh.updateMatrix();
    parent.add(mesh);
    return mesh;
  };

  const m1 = makeRelief(sharedMat);
  const m2 = makeRelief(sharedMat);
  const isolated = makeRelief(altMat);
  const sharedFlag = makeRelief(sharedMat, { sharedGeometry: true });

  instanceFacadeRelief(parent, () => unitGeo);

  const instanced = parent.children.filter(c => c.isInstancedMesh);
  assert.equal(instanced.length, 1);
  assert.equal(instanced[0].name, 'facade-relief-instances');
  assert.equal(instanced[0].count, 2);
  assert.equal(instanced[0].userData.sharedGeometry, true);
  assert.deepEqual(reliefSamples.get(instanced[0]), [m1, m2]);
  assert.equal(m1.geometry, unitGeo);
  assert.equal(m2.geometry, unitGeo);
  assert.ok(parent.children.includes(isolated));
  assert.ok(parent.children.includes(sharedFlag));
});

test('world-debug: exposes debug API, handles non-finite player state, and filters historic/NPC data', () => {
  const entryValid = {
    key: '0_0',
    streetscape: {
      eyeLevel: { score: 0.9 },
      historic: { gates: 2, memorials: 1, colliders: 3, drawCalls: 1, mesh: { material: { emissiveIntensity: 0.4 } } },
    },
  };
  const entryEmpty = { key: '1_0', streetscape: { historic: { drawCalls: 0 } } };
  const context = {
    getScenicArrival: () => ({ ok: true }),
    getTravelState: () => ({ x: 10, y: 1, z: 20, yaw: 0.5 }),
    traffic: { signalVehicles: () => [] },
    streetscapeKit: { getSignalTime: () => 12 },
    entries: new Map([['0_0', entryValid], ['1_0', entryEmpty]]),
    player: { x: NaN, z: 20, groundY: NaN, yaw: NaN, pitch: 0.1, distanceWalked: 5 },
    start: { x: 3, z: 4 },
    spatialRevision: 7,
    npcs: [
      { root: { visible: true, position: { x: 1, y: 0, z: 2 }, rotation: { y: 0 } } },
      { root: { visible: false, position: { x: 9, y: 0, z: 9 }, rotation: { y: 0 } } },
    ],
    mobilityState: () => 'walking',
    weather: 'clear',
    inflight: new Set(),
    blocked: { reason: 'wall' },
    qualityMode: 'high',
    photoAim: { resumeFov: 60 },
    baseFov: 50,
    getClockState: () => ({ hour: 14 }),
    getLastCapture: () => null,
    wuyiKit: { setLabelsVisible: () => {} },
  };

  const debug = createWorldDebug(context);
  assert.deepEqual(debug.getNpcMapPositions(), [{ x: 1, z: 2 }]);
  assert.equal(debug.getLocalMapRevision(), 7);
  assert.equal(debug.getQuality(), 'high');
  assert.equal(debug.getPhotoResumeFov(), 60);
  assert.deepEqual(debug.getHistoricStreetsEvidence(), [
    { owner: '0_0', gates: 2, memorials: 1, colliders: 3, drawCalls: 1, lanternGlow: 0.4 },
  ]);

  const fallbackState = debug.getState();
  assert.equal(fallbackState.x, 3);
  assert.equal(fallbackState.z, 20);
  assert.equal(fallbackState.yaw, 0);
  assert.equal(fallbackState.activeChunks, 2);
  assert.equal(fallbackState.npcCount, 2);
  assert.deepEqual(fallbackState.blocked, { reason: 'wall' });

  const controls = {};
  exposeWorldDebug(controls, context);
  assert.equal(typeof controls.debug.getMapPose, 'function');
  assert.equal(controls.debug.getLocalMapRevision(), 7);
  assert.equal(typeof controls.getMapPose, 'function');
  assert.equal(controls.getLocalMapRevision(), 7);
});

test('home-menu: binds single/multi-city picker, panel triggers, and locale labels', () => {
  const { doc, root } = createMiniDom();
  const makeEl = (tag, id, text = '') => {
    const el = doc.createElement(tag);
    if (id) el.id = id;
    el.textContent = text;
    root.append(el);
    return el;
  };
  makeEl('div', 'home-city');
  const onlineCity = makeEl('input', 'online-city');
  onlineCity.value = 'changsha';
  const onlineForm = makeEl('form', 'online-form');
  let formInputs = 0;
  onlineForm.addEventListener('input', () => { formInputs++; });
  const startBtn = makeEl('button', 'start-button');
  makeEl('h1', 'home-title');
  const subtitle = makeEl('p', '');
  subtitle.className = 'home-subtitle';
  makeEl('button', 'home-multiplayer');
  const official = makeEl('button', 'home-official');
  official.append(doc.createElement('small'));
  const settingsBtn = makeEl('button', 'home-settings');
  settingsBtn.disabled = true;
  const serverBtn = makeEl('button', 'home-server');
  serverBtn.disabled = true;
  const accountBtn = makeEl('button', 'welcome-account', '登录 / 注册');
  accountBtn.disabled = true;

  const panels = [];
  class FakeMutationObserver {
    observe() {}
  }
  class FakeOption {
    constructor(text, value) {
      this.textContent = text;
      this.value = value;
      this.children = [];
    }
  }
  withGlobals({
    MutationObserver: FakeMutationObserver,
    Option: FakeOption,
    localStorage: { getItem: () => null },
  }, () => {
    setLocale('zh-CN');
    const api = bindHomeMenu({
      document: doc,
      buildInfo: { cityDescriptors: [{ id: 'changsha', shortName: '长沙' }, { id: 'zhuzhou', shortName: '株洲' }] },
      showPanel: (panel, trigger) => panels.push([panel, trigger.id]),
    });
    assert.equal(settingsBtn.disabled, false);
    assert.equal(serverBtn.disabled, false);
    assert.equal(accountBtn.disabled, false);
    assert.equal(accountBtn.textContent, '登录');
    assert.equal(startBtn.textContent, '进入世界');

    settingsBtn.click();
    serverBtn.click();
    assert.deepEqual(panels, [['settings-panel', 'home-settings'], ['home-network', 'home-server']]);

    const select = doc.getElementById('home-city').children[0];
    assert.equal(select.options.length, 2);
    select.value = 'zhuzhou';
    select.onchange();
    assert.equal(onlineCity.value, 'zhuzhou');
    assert.equal(formInputs, 1);
    assert.match(official.querySelector('small').textContent, /株洲/);

    setLocale('en');
    api.locale();
    assert.equal(startBtn.textContent, 'Enter world');
    assert.equal(doc.getElementById('home-title').textContent, 'Block World');
    setLocale('zh-CN');
  });
});

test('home-menu: works without .home-subtitle and toggles new/saved start labels', () => {
  const { doc, root } = createMiniDom();
  const makeEl = (tag, id, text = '') => {
    const el = doc.createElement(tag);
    if (id) el.id = id;
    el.textContent = text;
    root.append(el);
    return el;
  };
  makeEl('div', 'home-city');
  const onlineCity = makeEl('input', 'online-city');
  onlineCity.value = 'changsha';
  makeEl('form', 'online-form');
  const startBtn = makeEl('button', 'start-button');
  const title = makeEl('h1', 'home-title');
  makeEl('button', 'home-multiplayer');
  const official = makeEl('button', 'home-official');
  official.append(doc.createElement('small'));
  const settingsBtn = makeEl('button', 'home-settings');
  const serverBtn = makeEl('button', 'home-server');
  const accountBtn = makeEl('button', 'welcome-account', '登录 / 注册');

  let savedJson = null;
  class FakeMutationObserver {
    observe() {}
  }
  withGlobals({
    MutationObserver: FakeMutationObserver,
    localStorage: { getItem: () => savedJson },
  }, () => {
    setLocale('zh-CN');
    const api = bindHomeMenu({
      document: doc,
      buildInfo: { cityDescriptors: [{ id: 'changsha', shortName: '长沙' }] },
      showPanel: () => {},
    });
    assert.equal(doc.querySelector('.home-subtitle'), null);
    assert.equal(title.textContent, '方块世界');
    assert.equal(startBtn.textContent, '进入世界');
    assert.equal(accountBtn.textContent, '登录');
    assert.equal(settingsBtn.disabled, false);
    assert.equal(serverBtn.disabled, false);

    savedJson = JSON.stringify({ visited: ['wuyi'] });
    api.locale();
    assert.equal(startBtn.textContent, '继续游玩');

    setLocale('en');
    api.locale();
    assert.equal(startBtn.textContent, 'Continue playing');
    assert.equal(title.textContent, 'Block World');
    setLocale('zh-CN');
  });
});

test('home-shell & retired home-gallery: zero gallery/video playback and single early-click boot queue', async () => {
  const { doc, root } = createMiniDom();
  const welcome = doc.createElement('section');
  welcome.id = 'welcome';
  welcome.dataset.bootState = 'loading';
  const startBtn = doc.createElement('button');
  startBtn.id = 'start-button';
  startBtn.disabled = true;
  const bootStatus = doc.createElement('p');
  bootStatus.id = 'welcome-boot-status';
  welcome.append(startBtn, bootStatus);

  const legacyGallery = doc.createElement('div');
  legacyGallery.className = 'home-gallery';
  const legacyCard = doc.createElement('article');
  legacyCard.className = 'gallery-card media-card';
  legacyCard.dataset.slot = 'night';
  const legacyVideo = doc.createElement('video');
  legacyVideo.dataset.src = 'clip-night.webm';
  let videoPlayCalls = 0;
  legacyVideo.play = () => {
    videoPlayCalls++;
    return Promise.resolve();
  };
  legacyCard.append(legacyVideo);
  legacyGallery.append(legacyCard);
  welcome.append(legacyGallery);
  root.append(welcome);

  let ioInstances = 0;
  let fetchCalls = 0;
  let moInstances = 0;
  let moDisconnects = 0;
  let moCallback = null;
  let moOptions = null;
  class ForbiddenIO {
    constructor() { ioInstances++; }
    observe() {}
  }
  class FakeMO {
    constructor(cb) {
      moInstances++;
      moCallback = cb;
    }
    observe(_target, options) { moOptions = options; }
    disconnect() { moDisconnects++; }
  }

  await withGlobals({
    document: doc,
    IntersectionObserver: ForbiddenIO,
    MutationObserver: FakeMO,
    fetch: () => {
      fetchCalls++;
      return Promise.resolve({ ok: false });
    },
  }, async () => {
    assert.equal(bindHomeGallery(welcome), undefined);
    assert.equal(ioInstances, 0);
    assert.equal(fetchCalls, 0);
    assert.equal(legacyVideo.src, '');
    assert.equal(videoPlayCalls, 0);

    await import(`../src/home-shell.mjs?t=${Date.now()}`);
    assert.equal(startBtn.disabled, false, 'shell accepts clicks while the app module is pending');
    assert.equal(ioInstances, 0);
    assert.equal(fetchCalls, 0);
    assert.equal(moInstances, 0);
    assert.equal(legacyVideo.src, '');
    assert.equal(videoPlayCalls, 0);

    // First early click queues once; duplicate early clicks do not create extra observers.
    startBtn.click();
    startBtn.click();
    assert.equal(bootStatus.textContent, '正在准备街区…');
    assert.equal(moInstances, 1);
    assert.ok(moOptions.attributeFilter.includes('data-boot-state'));
    assert.ok(moOptions.attributeFilter.includes('data-scene-ready'));

    let booted = 0;
    startBtn.disabled = true;
    startBtn.onclick = () => { booted++; };
    moCallback();
    assert.equal(booted, 0);
    assert.equal(moDisconnects, 0);

    startBtn.disabled = false;
    welcome.dataset.bootState = 'ready';
    welcome.dataset.sceneReady = 'true';
    moCallback();
    moCallback();
    assert.equal(booted, 1);
    assert.equal(moDisconnects, 1);
  });
});

test('server-panel: handles target selection, passcode validation, community confirmation, and private room lifecycle', async () => {
  const { doc, root, MiniEvent } = createMiniDom();
  const container = doc.createElement('div');
  root.append(container);

  const selections = [];
  let createdCount = 0;
  const panel = mountServerPanel({
    container,
    getCity: () => ({ id: 'changsha', packVersion: 1, networkHash: 'abc' }),
    getDraft: () => ({ spawnChoice: 'wuyi' }),
    onSelect: intent => selections.push(intent),
    officialAvailable: false,
    clipboard: { writeText: () => Promise.resolve() },
    roomClient: {
      create: async () => {
        createdCount++;
        return { roomId: 'abcdefghijklmnopqrstuA', ownerToken: 'tok', inviteId: 'abcdefghijklmnopqrstuA', passcode: 'A2B3C4', count: 1, capacity: 8, full: false };
      },
      close: async () => null,
    },
  });

  const buttons = container.querySelectorAll('button');
  const findBtn = label => buttons.find(b => b.textContent === label);
  assert.equal(findBtn('官方大厅').disabled, true);

  findBtn('本机独享').click();
  assert.equal(selections.at(-1).target.type, 'local');

  // Invalid passcode shows status without selecting
  const codeForm = container.querySelectorAll('form')[0];
  const codeInput = codeForm.querySelectorAll('input')[0];
  codeInput.value = '123';
  codeForm.dispatchEvent(new MiniEvent('submit'));
  assert.equal(selections.length, 1);

  // Valid 6-char passcode selects invitation
  codeInput.value = 'a2b3c4';
  codeForm.dispatchEvent(new MiniEvent('submit'));
  assert.equal(selections.at(-1).target.type, 'invitation');
  assert.equal(entryInvitation(selections.at(-1))?.passcode, 'A2B3C4');

  // Community endpoint review + confirmation
  const communityForm = container.querySelectorAll('form')[1];
  const addressInput = communityForm.querySelectorAll('input')[0];
  addressInput.value = 'wss://city.example.net/city';
  communityForm.dispatchEvent(new MiniEvent('submit'));
  const confirmBtn = findBtn('确认域名并选择');
  assert.equal(confirmBtn.hidden, false);
  confirmBtn.click();
  assert.equal(selections.at(-1).target.type, 'community');
  assert.equal(panel.hasConfirmedEndpoint('wss://city.example.net/city'), true);

  // Create private room asynchronously
  const createBtn = findBtn('创建私密房');
  createBtn.click();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(createdCount, 1);
  assert.equal(createBtn.textContent, '选择我的私密房');

  panel.dispose();
  assert.equal(container.children.length, 0);
});

test('route-worker: initializes routing graph, computes routes, and reports structured errors', async () => {
  const posted = [];
  const fakeSelf = {
    onmessage: null,
    postMessage(msg) {
      posted.push(msg);
    },
  };

  await withGlobals({ self: fakeSelf }, async () => {
    await import(`../src/route-worker.mjs?t=${Date.now()}`);
    assert.equal(typeof fakeSelf.onmessage, 'function');

    // Before init: findRoute fails cleanly
    fakeSelf.onmessage({ data: { id: 1, type: 'findRoute', payload: {} } });
    assert.equal(posted.at(-1).type, 'error');
    assert.equal(posted.at(-1).success, false);
    assert.match(posted.at(-1).error, /not initialized/i);

    // Unknown message type
    fakeSelf.onmessage({ data: { id: 2, type: 'unknown' } });
    assert.equal(posted.at(-1).type, 'error');
    assert.equal(posted.at(-1).success, false);

    // Init minimal graph and findRoute
    const payload = {
      nodes: [
        ['n1', 0, 0, 0],
        ['n2', 100, 0, 0],
      ],
      edges: [
        ['n1', 'n2'],
      ],
    };
    fakeSelf.onmessage({ data: { id: 3, type: 'init', payload } });
    assert.equal(posted.at(-1).type, 'init_done');
    assert.equal(posted.at(-1).success, true);
    assert.ok(posted.at(-1).nodeCount >= 2);
    assert.ok(posted.at(-1).edgeCount >= 1);

    fakeSelf.onmessage({
      data: {
        id: 4,
        type: 'findRoute',
        payload: { start: { x: 5, y: 0, z: 0 }, target: { x: 95, y: 0, z: 0 } },
      },
    });
    assert.equal(posted.at(-1).type, 'findRoute_done');
    assert.equal(posted.at(-1).success, true);
    assert.ok(posted.at(-1).result);
  });
});
