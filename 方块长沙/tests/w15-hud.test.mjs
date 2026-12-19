import test from 'node:test';
import assert from 'node:assert/strict';
import { createCityExperience, bearingTo } from '../src/city-experience.mjs';
import { syncFishingHud } from '../src/game-hud.mjs';

function makeElement(tag, initial = {}) {
  const attrs = new Map();
  const children = [];
  const styleProps = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    dataset: {},
    hidden: false,
    textContent: '',
    offsetHeight: initial.offsetHeight ?? 0,
    style: {
      setProperty(name, value) { styleProps.set(name, value); },
      getPropertyValue(name) { return styleProps.get(name) ?? ''; },
    },
    get children() { return children; },
    setAttribute(name, value) { attrs.set(name, String(value)); },
    getAttribute(name) { return attrs.get(name) ?? null; },
    hasAttribute(name) { return attrs.has(name); },
    removeAttribute(name) { attrs.delete(name); },
    replaceChildren(...nodes) { children.length = 0; children.push(...nodes); },
    querySelector(selector) {
      if (selector === 'kbd') return children.find(child => child.tagName === 'KBD') ?? null;
      if (selector === '[data-button-label]') return children.find(child => child.dataset && 'buttonLabel' in child.dataset) ?? null;
      return null;
    },
    getBoundingClientRect() {
      return { height: initial.rectHeight ?? el.offsetHeight };
    },
  };
  return el;
}

function makeHudDoc({ barHeight = 56 } = {}) {
  const bar = makeElement('div', { rectHeight: barHeight });
  const line = makeElement('div');
  const actions = makeElement('div');
  const root = makeElement('html');
  const byId = new Map([
    ['street-life-bar', bar],
    ['street-life-line', line],
    ['street-life-actions', actions],
  ]);
  return {
    documentElement: root,
    getElementById(id) { return byId.get(id) ?? null; },
    createElement(tag) { return makeElement(tag); },
    bar, line, actions, root,
  };
}

test('syncFishingHud renders at most one E key hint and syncs --hud-action-clearance', () => {
  const doc = makeHudDoc({ barHeight: 64 });
  const result = syncFishingHud(doc, {
    venue: {
      venue: { name: '茶颜悦色', portalId: 'p1' },
      inside: true,
      station: { id: 'pickup' },
      atExit: true,
    },
  });
  assert.ok(result);
  assert.equal(doc.bar.hidden, false);
  const kbdCount = doc.actions.children.filter(btn => Boolean(btn.querySelector('kbd'))).length;
  assert.equal(kbdCount, 1);
  assert.equal(doc.actions.children.length, 2);
  assert.equal(doc.root.style.getPropertyValue('--hud-action-clearance'), '172px');

  syncFishingHud(doc, {});
  assert.equal(doc.bar.hidden, true);
  assert.equal(doc.root.style.getPropertyValue('--hud-action-clearance'), '168px');
});

test('city-experience aligns nearby and tracked coordinates using resolved entrance/arrival target', () => {
  const poi = {
    id: 'orange-isle',
    name: '橘子洲',
    district: '岳麓区',
    world: { x: 1100, z: 0 },
  };
  const exp = createCityExperience([poi]);
  const saved = { trackedTarget: 'visit:orange-isle', discoveries: {}, photos: {}, photoStamps: [] };

  const arrivalTarget = { x: 60, z: 0 };
  const state = {
    x: 0,
    z: 0,
    visitTargets: {},
    arrivals: [{ poiId: 'orange-isle', name: '橘子洲', world: arrivalTarget }],
  };

  const tracked = exp.tracked(saved, state);
  const nearby = exp.nearby(state, saved);
  assert.equal(nearby.length, 1);
  assert.deepEqual(tracked.world, arrivalTarget);
  assert.deepEqual(nearby[0].world, arrivalTarget);
  assert.equal(Math.round(bearingTo(state, tracked.world).distance), Math.round(nearby[0].distance));
});
