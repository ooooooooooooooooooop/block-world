import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { makeBlockPerson } from '../src/character.mjs';
import { PRODUCTS } from '../src/economy-catalog.mjs';
import { buildStreetPlayCard } from '../src/expansion-panels-ui.mjs';
import {
  createStreetToys,
  listLocalStreetToys,
  LOCAL_STREET_TOY_PROPS,
  STREET_HORN_COOLDOWN,
} from '../src/street-toys.mjs';
import {
  createStreetTricks,
  listStreetTrickPresets,
  TRICK_ACTIONS,
} from '../src/street-tricks.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');

function createMockDocument() {
  let innerHtmlWriteCount = 0;

  function makeNode(tag) {
    return {
      tagName: tag.toUpperCase(),
      className: '',
      children: [],
      attributes: new Map(),
      dataset: {},
      disabled: false,
      type: '',
      onclick: null,
      _textContent: '',
      get textContent() {
        return this._textContent;
      },
      set textContent(val) {
        this._textContent = String(val);
      },
      get innerHTML() {
        return '';
      },
      set innerHTML(_val) {
        innerHtmlWriteCount += 1;
        throw new Error('innerHTML must not be used');
      },
      setAttribute(name, value) {
        this.attributes.set(name, String(value));
      },
      getAttribute(name) {
        return this.attributes.get(name) ?? null;
      },
      append(...items) {
        for (const item of items) {
          if (item) this.children.push(item);
        }
      },
      appendChild(item) {
        if (item) this.children.push(item);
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
      allText() {
        const parts = [];
        const walk = cur => {
          if (cur._textContent) parts.push(cur._textContent);
          for (const child of cur.children ?? []) walk(child);
        };
        walk(this);
        return parts.join(' ');
      },
    };
  }

  return {
    get innerHtmlWrites() {
      return innerHtmlWriteCount;
    },
    createElement(tag) {
      return makeNode(tag);
    },
    createElementNS(_ns, tag) {
      return makeNode(tag);
    },
  };
}

test('buildStreetPlayCard: renders all local street props, presets, 5 action buttons and respects zero-innerHTML', () => {
  const doc = createMockDocument();
  const events = [];
  const toys = listLocalStreetToys();
  const presets = listStreetTrickPresets();

  const card = buildStreetPlayCard(doc, {
    toys,
    presets,
    actions: TRICK_ACTIONS,
    toysState: {
      equipment: { wrist: 'glow-bracelet', head: 'bouncing-duck-hat' },
      held: 'folding-stool',
      status: 'cool',
      statusRemainingMs: 12400,
      action: null,
      blocked: false,
      hornReady: false,
    },
    trickState: null,
    onHoldToy: sku => events.push(['toy-hold', sku]),
    onUseProp: sku => events.push(['toy-use-prop', sku]),
    onStowToy: () => events.push(['toy-stow']),
    onUnequipSlot: slot => events.push(['toy-unequip', slot]),
    onWave: () => events.push(['toy-wave']),
    onNod: () => events.push(['toy-nod']),
    onStartTrick: presetId => events.push(['trick-start', presetId]),
    onTrickInput: act => events.push(['trick-input', act]),
    onCancelTrick: () => events.push(['trick-cancel']),
    t: s => s,
  });

  assert.equal(doc.innerHtmlWrites, 0);
  assert.equal(card.dataset.cardKind, 'street');
  const text = card.allText();
  assert.match(text, /街头玩耍/);
  assert.match(text, /折叠小马扎/);
  assert.match(text, /荧光应援棒/);
  assert.match(text, /便携小风扇/);
  assert.match(text, /街头羽毛球拍/);
  assert.match(text, /星城广场舞节拍/);
  assert.match(text, /花鼓戏身段彩蛋/);
  assert.match(text, /喇叭冷却中/);
  assert.match(text, /清凉状态/);

  const holdBtns = card.queryAll(n => n.dataset?.action === 'toy-hold');
  const useBtns = card.queryAll(n => n.dataset?.action === 'toy-use-prop');
  assert.equal(holdBtns.length, Object.keys(LOCAL_STREET_TOY_PROPS).length);
  assert.equal(useBtns.length, Object.keys(LOCAL_STREET_TOY_PROPS).length);

  holdBtns.find(b => b.dataset.sku === 'mini-fan').onclick();
  useBtns.find(b => b.dataset.sku === 'glow-wand').onclick();
  card.queryAll(n => n.dataset?.action === 'toy-stow')[0].onclick();
  card.queryAll(n => n.dataset?.action === 'toy-wave')[0].onclick();
  card.queryAll(n => n.dataset?.action === 'toy-nod')[0].onclick();
  card.queryAll(n => n.dataset?.action === 'toy-unequip' && n.dataset.slot === 'wrist')[0].onclick();
  card.queryAll(n => n.dataset?.action === 'toy-unequip' && n.dataset.slot === 'head')[0].onclick();
  card.queryAll(n => n.dataset?.action === 'trick-start')[0].onclick();

  // Idle trick buttons are rendered with 1-5 key hints and disabled
  const trickBtns = card.queryAll(n => n.dataset?.action === 'trick-input');
  assert.equal(trickBtns.length, 5);
  assert.deepEqual(trickBtns.map(b => b.dataset.keyHint), ['1', '2', '3', '4', '5']);
  assert.ok(trickBtns.every(b => b.disabled === true));

  assert.deepEqual(events, [
    ['toy-hold', 'mini-fan'],
    ['toy-use-prop', 'glow-wand'],
    ['toy-stow'],
    ['toy-wave'],
    ['toy-nod'],
    ['toy-unequip', 'wrist'],
    ['toy-unequip', 'head'],
    ['trick-start', presets[0].id],
  ]);
});

test('buildStreetPlayCard: renders blocked notice, active trick highlight, and English localization cleanly', () => {
  const doc = createMockDocument();
  const enMap = {
    '街头玩耍': 'Street Play',
    '需下车到户外': 'On foot outdoors',
    '节拍进行中': 'Trick Active',
    '随身街头道具': 'Street Props',
    '收起道具': 'Stow Prop',
    '结束本轮': 'Cancel Trick',
  };
  const tEn = zh => enMap[zh] ?? zh;

  const blockedCard = buildStreetPlayCard(doc, {
    toys: listLocalStreetToys(),
    presets: listStreetTrickPresets(),
    toysState: { blocked: true, held: null, equipment: {}, hornReady: true },
    trickState: null,
    t: tEn,
  });
  assert.ok(blockedCard.queryAll(n => n.dataset?.streetBlocked === 'true').length === 1);
  assert.match(blockedCard.allText(), /On foot outdoors/);
  assert.equal(blockedCard.queryAll(n => n.dataset?.action === 'toy-stow')[0].disabled, true);

  const inputs = [];
  let cancelled = 0;
  const activeCard = buildStreetPlayCard(doc, {
    toys: listLocalStreetToys(),
    presets: listStreetTrickPresets(),
    actions: TRICK_ACTIONS,
    toysState: { blocked: false, held: null, equipment: {}, hornReady: true },
    trickState: {
      phase: 'active',
      presetId: 'huagu-step',
      presetName: '花鼓戏身段彩蛋',
      stepIndex: 2,
      totalSteps: 10,
      streak: 2,
      comboScore: 200,
      currentStep: { index: 2, action: 'hop' },
      lastFeedback: { message: '稳稳接住！' },
    },
    onTrickInput: act => inputs.push(act),
    onCancelTrick: () => { cancelled += 1; },
    t: s => s,
  });

  const activeText = activeCard.allText();
  assert.match(activeText, /节拍进行中/);
  assert.match(activeText, /3\/10/);
  assert.match(activeText, /稳稳接住/);

  const trickBtns = activeCard.queryAll(n => n.dataset?.action === 'trick-input');
  assert.ok(trickBtns.every(b => b.disabled === false));
  const hopBtn = trickBtns.find(b => b.dataset.trickAction === 'hop');
  assert.equal(hopBtn.dataset.active, 'true');
  assert.equal(hopBtn.dataset.keyHint, '3');
  hopBtn.onclick();
  activeCard.queryAll(n => n.dataset?.action === 'trick-cancel')[0].onclick();

  assert.deepEqual(inputs, ['hop']);
  assert.equal(cancelled, 1);
});

test('non-mock integration: buildStreetPlayCard -> world.mjs actStreetPlay forwarding -> real createStreetToys & createStreetTricks', t => {
  const parent = new THREE.Group();
  const firstPersonMount = new THREE.Group();
  const local = makeBlockPerson();
  const player = { x: 10, y: 6, z: 15, yaw: 0 };
  parent.add(local.root, firstPersonMount);
  local.root.position.set(player.x, player.y, player.z);

  const toys = createStreetToys({
    parent,
    playerRoot: local.root,
    firstPersonMount,
    keyAt: () => 'chunk',
    random: () => 0.5,
  });
  t.after(toys.dispose);
  toys.setView(player, { blocked: false, first: false });

  const tricks = createStreetTricks({ idPrefix: 'test-street-trick' });

  // Mirror exact forwarding logic from src/world.mjs:10292-10324
  let blocked = false;
  function actStreetPlay(action, value) {
    if (blocked) return false;
    if (action?.startsWith?.('toy-')) {
      return toys.act(action.slice(4), value);
    }
    if (action === 'trick-start') {
      return Boolean(value && typeof value === 'object' && tricks.start(player, value));
    }
    if (action === 'trick-input') {
      const res = tricks.input(value, player);
      return Boolean(res?.ok);
    }
    if (action === 'trick-cancel') {
      return tricks.cancel(value || 'manual');
    }
    return false;
  }

  // Confirm invalid legacy names return false in real streetToys
  assert.equal(actStreetPlay('toy-use', 'folding-stool'), false);
  assert.equal(actStreetPlay('toy-equip', { toyId: 'skateboard' }), false);

  const doc = createMockDocument();
  const results = [];
  const render = () => buildStreetPlayCard(doc, {
    toys: listLocalStreetToys(),
    presets: listStreetTrickPresets(),
    actions: TRICK_ACTIONS,
    toysState: toys.getState(),
    trickState: tricks.getState().phase === 'idle' ? null : tricks.getState(),
    onHoldToy: sku => results.push(['toy-hold', sku, actStreetPlay('toy-hold', sku)]),
    onUseProp: sku => results.push(['toy-use-prop', sku, actStreetPlay('toy-use-prop', sku)]),
    onStowToy: () => results.push(['toy-stow', actStreetPlay('toy-stow')]),
    onUnequipSlot: slot => results.push(['toy-unequip', slot, actStreetPlay('toy-unequip', slot)]),
    onWave: () => results.push(['toy-wave', actStreetPlay('toy-wave')]),
    onNod: () => results.push(['toy-nod', actStreetPlay('toy-nod')]),
    onStartTrick: presetId => results.push(['trick-start', presetId, actStreetPlay('trick-start', { presetId })]),
    onTrickInput: act => results.push(['trick-input', act, actStreetPlay('trick-input', act)]),
    onCancelTrick: () => results.push(['trick-cancel', actStreetPlay('trick-cancel', 'manual')]),
    t: s => s,
  });

  // 1. Hold & duplicate-hold guard
  let card = render();
  card.queryAll(n => n.dataset?.action === 'toy-hold' && n.dataset.sku === 'folding-stool')[0].onclick();
  assert.equal(toys.getState().held, 'folding-stool');
  card.queryAll(n => n.dataset?.action === 'toy-hold' && n.dataset.sku === 'folding-stool')[0].onclick();

  // 2. Use prop -> triggers real gesture + statusEffect
  card = render();
  card.queryAll(n => n.dataset?.action === 'toy-use-prop' && n.dataset.sku === 'mini-fan')[0].onclick();
  assert.equal(toys.getState().held, 'mini-fan');
  assert.equal(toys.getState().action, 'cool-breeze');
  assert.equal(toys.getState().status, 'cool');

  // 3. Stow prop -> clears held & active gesture
  card = render();
  card.queryAll(n => n.dataset?.action === 'toy-stow')[0].onclick();
  assert.equal(toys.getState().held, null);
  assert.equal(toys.getState().action, null);

  // 4. Equipment wave / nod / unequip
  assert.equal(toys.restoreEquipment({ wrist: 'glow-bracelet', head: 'bouncing-duck-hat' }), true);
  card = render();
  card.queryAll(n => n.dataset?.action === 'toy-wave')[0].onclick();
  card.queryAll(n => n.dataset?.action === 'toy-nod')[0].onclick();
  card.queryAll(n => n.dataset?.action === 'toy-unequip' && n.dataset.slot === 'wrist')[0].onclick();
  card.queryAll(n => n.dataset?.action === 'toy-unequip' && n.dataset.slot === 'head')[0].onclick();
  assert.deepEqual(toys.getState().equipment, {});

  // 5. Horn cooldown reflection
  const hornEffect = { ...PRODUCTS['novelty-horn'].effect, sku: 'novelty-horn', target: 'self' };
  assert.equal(toys.applyEffects({ ok: true, effects: [hornEffect] }), true);
  assert.equal(toys.getState().hornReady, false);
  assert.equal(toys.applyEffects({ ok: true, effects: [hornEffect] }), false);
  toys.update(STREET_HORN_COOLDOWN + 0.05);
  assert.equal(toys.getState().hornReady, true);

  // 6. Start real trick preset, hit beat on time, miss wrong beat, then cancel
  card = render();
  card.queryAll(n => n.dataset?.action === 'trick-start' && n.dataset.presetId === 'changsha-square-dance')[0].onclick();
  assert.equal(tricks.getState().phase, 'active');

  const firstStep = tricks.getState().currentStep;
  tricks.update(firstStep.idealTime, player);
  card = render();
  card.queryAll(n => n.dataset?.action === 'trick-input' && n.dataset.trickAction === firstStep.action)[0].onclick();
  assert.equal(tricks.getState().validHits, 1);
  assert.equal(tricks.getState().streak, 1);

  // Wrong action immediately returns false and records honest feedback
  const secondStep = tricks.getState().currentStep;
  const wrongAction = TRICK_ACTIONS.find(a => a !== secondStep.action);
  card = render();
  card.queryAll(n => n.dataset?.action === 'trick-input' && n.dataset.trickAction === wrongAction)[0].onclick();
  assert.ok(tricks.getState().lastFeedback?.message);

  // Cancel trick
  card = render();
  card.queryAll(n => n.dataset?.action === 'trick-cancel')[0].onclick();
  assert.equal(tricks.getState().phase, 'idle');

  // 7. Blocked state (riding / indoor / photo mode) returns false
  blocked = true;
  toys.setView(player, { blocked: true, first: false });
  card = render();
  card.queryAll(n => n.dataset?.action === 'toy-hold' && n.dataset.sku === 'glow-wand')[0].onclick();
  card.queryAll(n => n.dataset?.action === 'trick-start' && n.dataset.presetId === 'huagu-step')[0].onclick();

  assert.deepEqual(results, [
    ['toy-hold', 'folding-stool', true],
    ['toy-hold', 'folding-stool', false],
    ['toy-use-prop', 'mini-fan', true],
    ['toy-stow', true],
    ['toy-wave', true],
    ['toy-nod', true],
    ['toy-unequip', 'wrist', true],
    ['toy-unequip', 'head', true],
    ['trick-start', 'changsha-square-dance', true],
    ['trick-input', firstStep.action, true],
    ['trick-input', wrongAction, false],
    ['trick-cancel', true],
    ['toy-hold', 'glow-wand', false],
    ['trick-start', 'huagu-step', false],
  ]);

  // Zero PointLight invariant
  parent.traverse(obj => assert.equal(Boolean(obj.isPointLight), false));
});

test('app.mjs wiring contract: street tab registered with real toy/trick actions and gated 1-5 keys', () => {
  const appSrc = readFileSync(resolve(ROOT, 'src/app.mjs'), 'utf8');
  assert.match(appSrc, /\['street',\s*localizedText\(\{zh:'街头玩耍',en:'Street'\}\)\]/);
  assert.match(appSrc, /actStreetPlay\?\.\('toy-hold'/);
  assert.match(appSrc, /actStreetPlay\?\.\('toy-use-prop'/);
  assert.match(appSrc, /actStreetPlay\?\.\('toy-stow'\)/);
  assert.match(appSrc, /actStreetPlay\?\.\('toy-unequip'/);
  assert.match(appSrc, /actStreetPlay\?\.\('toy-wave'\)/);
  assert.match(appSrc, /actStreetPlay\?\.\('toy-nod'\)/);
  assert.match(appSrc, /actStreetPlay\?\.\('trick-start'/);
  assert.match(appSrc, /actStreetPlay\?\.\('trick-input'/);
  assert.match(appSrc, /actStreetPlay\?\.\('trick-cancel'/);
  assert.doesNotMatch(appSrc, /actStreetPlay\?\.\('toy-use'/);
  assert.doesNotMatch(appSrc, /actStreetPlay\?\.\('toy-equip'/);
  assert.match(appSrc, /STREET_TRICK_KEY_ACTIONS=\['step-left','step-right','hop','spin','clap'\]/);
});
