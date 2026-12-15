import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  fishingMeterState, formatCaughtSummary, streetPlayControls, syncFishingHud, updateFishingMeter,
} from '../src/game-hud.mjs';
import { quoteCatch } from '../src/fish-market.mjs';
import { FISHING_CATCH_POOL } from '../src/fishing-catalog.mjs';
import { DEFAULT_LOCALE, setLocale } from '../src/i18n.mjs';

function makeElement(tag, id = '') {
  const attrs = new Map();
  const styles = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    id,
    hidden: false,
    textContent: '',
    dataset: {},
    children: [],
    style: {
      setProperty(k, v) { styles.set(k, String(v)); },
      getPropertyValue(k) { return styles.get(k) ?? ''; },
    },
    setAttribute(name, value) { attrs.set(name, String(value)); },
    getAttribute(name) { return attrs.get(name) ?? null; },
    removeAttribute(name) { attrs.delete(name); },
    replaceChildren(...nodes) { this.children = [...nodes]; },
    querySelector(selector) {
      for (const child of this.children) {
        if (matches(child, selector)) return child;
        const found = child.querySelector?.(selector);
        if (found) return found;
      }
      return null;
    },
  };
  return el;
}

function matches(el, selector) {
  if (selector === '[role="progressbar"]') return el.getAttribute('role') === 'progressbar';
  if (selector === '[data-safe-zone]') return Object.hasOwn(el.dataset, 'safeZone');
  if (selector === '[data-button-label]') return Object.hasOwn(el.dataset, 'buttonLabel');
  const fillMatch = selector.match(/^\[data-meter-fill="(.+)"\]$/);
  if (fillMatch) return el.dataset.meterFill === fillMatch[1];
  const needleMatch = selector.match(/^\[data-meter-needle="(.+)"\]$/);
  if (needleMatch) return el.dataset.meterNeedle === needleMatch[1];
  return false;
}

function makeFishingDoc() {
  const elements = new Map();
  const reg = (id, el) => { elements.set(id, el); return el; };

  const bar = reg('street-life-bar', makeElement('section', 'street-life-bar'));
  const line = reg('street-life-line', makeElement('p', 'street-life-line'));
  const meter = reg('fishing-meter', makeElement('div', 'fishing-meter'));
  meter.hidden = true;

  const makeRow = (id, fillName, { hasSafeZone = false, hasNeedle = false } = {}) => {
    const row = reg(id, makeElement('div', id));
    row.hidden = true;
    const track = makeElement('div');
    track.setAttribute('role', 'progressbar');
    const children = [];
    if (hasSafeZone) {
      const safe = makeElement('div');
      safe.dataset.safeZone = '';
      children.push(safe);
    }
    const fill = makeElement('div');
    fill.dataset.meterFill = fillName;
    children.push(fill);
    if (hasNeedle) {
      const needle = makeElement('div');
      needle.dataset.meterNeedle = fillName;
      children.push(needle);
    }
    track.replaceChildren(...children);
    row.replaceChildren(track);
    return row;
  };

  const chargeRow = makeRow('fishing-charge', 'charge');
  const tensionRow = makeRow('fishing-tension', 'tension', { hasSafeZone: true, hasNeedle: true });
  const staminaRow = makeRow('fishing-stamina', 'stamina');
  meter.replaceChildren(chargeRow, tensionRow, staminaRow);

  const actions = reg('street-life-actions', makeElement('div', 'street-life-actions'));
  bar.replaceChildren(line, meter, actions);

  return {
    getElementById: id => elements.get(id) ?? null,
    createElement: tag => makeElement(tag),
  };
}

test('index.html exposes stable fishing meter DOM inside #street-life-bar without photo main button', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const barMatch = html.match(/<section id="street-life-bar"[\s\S]*?<\/section>/);
  assert.ok(barMatch, 'missing #street-life-bar');
  const barHtml = barMatch[0];
  for (const id of ['street-life-line', 'street-life-actions', 'fishing-meter', 'fishing-charge', 'fishing-tension', 'fishing-stamina']) {
    assert.match(barHtml, new RegExp(`id="${id}"`), `missing #${id}`);
  }
  assert.match(barHtml, /data-safe-zone/);
  assert.doesNotMatch(barHtml, /photo|拍照/);
});

test('streetPlayControls covers all 8 fishing phases with no photo actions in zh-CN and en', () => {
  const spot = { interactionKind: 'river-fishing' };
  const fish = {
    id: 'topmouth-culter', kind: 'fish', name: '湘江翘嘴', nameEn: 'Xiang River Topmouth Culter',
    weightG: 520, lengthCm: 38, rarity: 'common', quip: '嘴角天生上扬，拍照都不用喊茄子。',
  };
  const souvenir = {
    id: 'orange-isle-slipper', kind: 'souvenir', name: '一只沾着橘子洲沙子的旧拖鞋', nameEn: 'Sandy Orange Isle Slipper',
    weightG: 140, lengthCm: 25, rarity: 'uncommon', quip: '左脚漂到了这里，右脚可能还在橘子洲。',
  };

  const phaseCases = [
    ['idle', { phase: 'idle' }, ['cast', 'exit']],
    ['charging', { phase: 'charging', rod: { charge: 0.6 } }, ['cast', 'exit']],
    ['casting', { phase: 'casting' }, ['exit']],
    ['waiting', { phase: 'waiting' }, ['exit']],
    ['biting', { phase: 'biting' }, ['hook', 'exit']],
    ['fighting', { phase: 'fighting', rod: { tension: 0.5, stamina: 0.7, safeMin: 0.28, safeMax: 0.72 } }, ['reel', 'exit']],
    ['caught-fish', { phase: 'caught', catch: fish, quip: fish.quip }, ['keep', 'hold', 'release', 'exit']],
    ['caught-souvenir', { phase: 'caught', catch: souvenir, quip: souvenir.quip }, ['hold', 'release', 'exit']],
    ['escaped-break', { phase: 'escaped', escapeReason: 'line-break' }, ['cast', 'exit']],
    ['escaped-slip', { phase: 'escaped', escapeReason: 'hook-slip' }, ['cast', 'exit']],
    ['escaped-missed', { phase: 'escaped', escapeReason: 'missed-bite' }, ['cast', 'exit']],
  ];

  for (const [label, river, expectedActions] of phaseCases) {
    const res = streetPlayControls({ spot, river });
    assert.deepEqual(res.buttons.map(b => b.action), expectedActions, `zh-CN actions mismatch for ${label}`);
    assert.ok(res.line.length > 0, `empty line for ${label}`);
    for (const btn of res.buttons) {
      assert.notEqual(btn.action, 'photo');
      assert.notEqual(btn.action, 'catch-photo');
    }
  }

  // Verify caught summary includes name, weight (g & jin), rarity and market quote
  const expectedPrice = quoteCatch({ speciesId: fish.id, weightG: fish.weightG, lengthCm: fish.lengthCm });
  const caughtLineZh = formatCaughtSummary(fish, fish.quip);
  assert.match(caughtLineZh, /湘江翘嘴/);
  assert.match(caughtLineZh, /520g（1\.04斤）/);
  assert.match(caughtLineZh, /常见/);
  assert.match(caughtLineZh, new RegExp(`参考价 ${expectedPrice} 长沙币`));

  try {
    setLocale('en');
    for (const [label, river, expectedActions] of phaseCases) {
      const res = streetPlayControls({ spot, river });
      assert.deepEqual(res.buttons.map(b => b.action), expectedActions, `en actions mismatch for ${label}`);
      assert.doesNotMatch([res.line, ...res.buttons.map(b => b.label)].join(' '), /\p{Script=Han}/u, `Han leaked in ${label}`);
    }
    const caughtLineEn = formatCaughtSummary(fish, fish.quip);
    assert.match(caughtLineEn, /Xiang River Topmouth Culter/);
    assert.match(caughtLineEn, /520 g \(1\.04 jin\)/);
    assert.match(caughtLineEn, /Common/);
    assert.match(caughtLineEn, new RegExp(`Est\\. ${expectedPrice} Changsha Coins`));
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
});

test('syncFishingHud updates meters continuously without replacing held button DOM nodes', () => {
  const doc = makeFishingDoc();
  const spot = { interactionKind: 'river-fishing' };

  // Enter idle -> hold cast button -> transition to charging -> update charge continuously
  syncFishingHud(doc, { spot, river: { phase: 'idle' } });
  const castButton = doc.getElementById('street-life-actions').children[0];
  assert.equal(castButton.dataset.streetAction, 'cast');
  assert.equal(castButton.dataset.holdAction, 'charge-start');
  assert.equal(castButton.dataset.releaseAction, 'cast');
  assert.equal(doc.getElementById('fishing-meter').hidden, true);

  for (const charge of [0.15, 0.45, 0.88]) {
    syncFishingHud(doc, { spot, river: { phase: 'charging', rod: { charge } } });
    assert.strictEqual(doc.getElementById('street-life-actions').children[0], castButton, 'held cast button DOM must not be replaced during charging');
    assert.equal(doc.getElementById('fishing-meter').hidden, false);
    assert.equal(doc.getElementById('fishing-charge').hidden, false);
    assert.equal(doc.getElementById('fishing-tension').hidden, true);
    assert.equal(doc.getElementById('fishing-charge').querySelector('[role="progressbar"]').getAttribute('aria-valuenow'), String(Math.round(charge * 100)));
  }

  // Transition to fighting -> continuous tension & stamina updates must keep reel button DOM stable
  syncFishingHud(doc, {
    spot,
    river: { phase: 'fighting', rod: { tension: 0.5, stamina: 0.9, safeMin: 0.28, safeMax: 0.72 } },
  });
  const reelButton = doc.getElementById('street-life-actions').children[0];
  assert.equal(reelButton.dataset.streetAction, 'reel');
  assert.equal(reelButton.dataset.holdAction, 'reel-start');
  assert.equal(reelButton.dataset.releaseAction, 'reel-stop');

  const frames = [
    { tension: 0.18, stamina: 0.82, expectedZone: 'slack' },
    { tension: 0.52, stamina: 0.54, expectedZone: 'safe' },
    { tension: 0.85, stamina: 0.21, expectedZone: 'danger' },
  ];
  for (const frame of frames) {
    syncFishingHud(doc, {
      spot,
      river: { phase: 'fighting', rod: { ...frame, safeMin: 0.28, safeMax: 0.72 } },
    });
    assert.strictEqual(doc.getElementById('street-life-actions').children[0], reelButton, 'held reel button DOM must not be replaced during fighting');
    assert.equal(doc.getElementById('fishing-tension').hidden, false);
    assert.equal(doc.getElementById('fishing-stamina').hidden, false);
    assert.equal(doc.getElementById('fishing-tension').dataset.zone, frame.expectedZone);
    assert.equal(doc.getElementById('fishing-stamina').querySelector('[role="progressbar"]').getAttribute('aria-valuenow'), String(Math.round(frame.stamina * 100)));
  }

  // Verify safe zone styling and hiding when exiting fighting
  const safeZone = doc.getElementById('fishing-tension').querySelector('[data-safe-zone]');
  assert.equal(safeZone.style.left, '28.0%');
  assert.equal(safeZone.style.width, '44.0%');

  const hiddenState = updateFishingMeter(doc, { phase: 'waiting' });
  assert.equal(hiddenState.visible, false);
  assert.equal(doc.getElementById('fishing-meter').hidden, true);

  // Sanity check fishingMeterState clamps out-of-range numbers
  const clamped = fishingMeterState({ phase: 'fighting', rod: { tension: 2, stamina: -1, safeMin: 0.28, safeMax: 0.72 } });
  assert.equal(clamped.tension, 1);
  assert.equal(clamped.stamina, 0);
  assert.equal(clamped.tensionZone, 'danger');
  assert.ok(FISHING_CATCH_POOL.length >= 9);
});
