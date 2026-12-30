import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { describeNearestInteractableHint, localizeInteractableHint } from '../src/nearby-interaction.mjs';
import { INTERACTION_HINT_MAX_DISTANCE } from '../src/actor-interaction.mjs';
import { DEFAULT_LOCALE, setLocale, t } from '../src/i18n.mjs';
import { EN } from '../src/i18n-en.mjs';
import { NAMED_NPCS } from '../src/story-quests.mjs';

test('W6-3: INTERACTION_HINT_MAX_DISTANCE remains <= 24m hard contract', () => {
  assert.ok(Number.isFinite(INTERACTION_HINT_MAX_DISTANCE));
  assert.ok(INTERACTION_HINT_MAX_DISTANCE <= 24, `expected <= 24, got ${INTERACTION_HINT_MAX_DISTANCE}`);
});

test('W6-3: same-level named NPC within 5-24m takes priority over nearer unnamed passerby', () => {
  const player = { x: 0, y: 62.5, z: 0, yaw: 0 };
  const unnamedBehind = { root: { position: { x: 0, y: 62.5, z: 6 }, parent: {} } };
  const zhouAhead = {
    namedNpc: NAMED_NPCS.zhou,
    name: '周姨',
    root: { position: { x: 0, y: 62.5, z: -14 }, parent: {} },
  };

  const zhDesktop = describeNearestInteractableHint({
    player,
    npcs: [unnamedBehind, zhouAhead],
    maxDistance: INTERACTION_HINT_MAX_DISTANCE,
    touch: false,
  });
  assert.match(zhDesktop, /正前方约 14 米是周姨/);
  assert.match(zhDesktop, /按 E 聊聊/);

  const zhTouch = describeNearestInteractableHint({
    player,
    npcs: [unnamedBehind, zhouAhead],
    maxDistance: INTERACTION_HINT_MAX_DISTANCE,
    touch: true,
  });
  assert.match(zhTouch, /正前方约 14 米是周姨/);
  assert.doesNotMatch(zhTouch, /\bE\b/);

  const behindNamed = describeNearestInteractableHint({
    player,
    npcs: [{ namedNpcId: 'aman', name: '阿满', root: { position: { x: 0, y: 62.5, z: 2.5 }, parent: {} } }],
    maxDistance: INTERACTION_HINT_MAX_DISTANCE,
  });
  assert.equal(behindNamed, '身后就是阿满，转身即可聊聊。');
});

test('W6-3: underground Uncle Chen is strictly isolated from surface level hints', () => {
  const surfacePlayer = { x: 0, y: 62.5, z: 0, yaw: 0 };
  const undergroundChen = {
    namedNpc: NAMED_NPCS.chen,
    name: '陈爹',
    root: { position: { x: 0, y: 56.0, z: -8 }, parent: {} },
  };
  const surfacePasserby = { root: { position: { x: 10, y: 62.5, z: 0 }, parent: {} } };

  const surfaceHint = describeNearestInteractableHint({
    player: surfacePlayer,
    npcs: [undergroundChen, surfacePasserby],
    maxDistance: INTERACTION_HINT_MAX_DISTANCE,
  });
  assert.doesNotMatch(surfaceHint, /陈爹/);
  assert.match(surfaceHint, /右侧约 10 米有位路人/);

  const undergroundPlayer = { x: 0, y: 56.0, z: 0, yaw: 0 };
  const undergroundHint = describeNearestInteractableHint({
    player: undergroundPlayer,
    npcs: [undergroundChen, surfacePasserby],
    maxDistance: INTERACTION_HINT_MAX_DISTANCE,
  });
  assert.match(undergroundHint, /正前方约 8 米是陈爹/);
});

test('W6-3: targets beyond 24m (e.g. 79m away) do not produce spurious distance hints', () => {
  const player = { x: 0, y: 62.5, z: 0, yaw: 0 };
  const farZhou = {
    namedNpc: NAMED_NPCS.zhou,
    name: '周姨',
    root: { position: { x: 0, y: 62.5, z: -79 }, parent: {} },
  };
  const msg = describeNearestInteractableHint({
    player,
    npcs: [farZhou],
    maxDistance: INTERACTION_HINT_MAX_DISTANCE,
  });
  assert.equal(msg, '走近一位路人，再按 E 打个招呼。');
  assert.doesNotMatch(msg, /79\s*米|周姨/);
});

test('W6-3: bilingual i18n-en templates actively translate dynamic named/passerby/shop hints via t()', () => {
  try {
    setLocale('en');
    const zhouZh = '正前方约 14 米是周姨，走近即可按 E 聊聊。';
    const zhouEn = localizeInteractableHint(zhouZh, { locale: 'en', translate: t });
    assert.equal(zhouEn, 'Auntie Zhou is about 14 m straight ahead. Walk closer and press E to chat.');
    assert.doesNotMatch(zhouEn, /\p{Script=Han}/u);

    const zhouTouchEn = localizeInteractableHint('右前方约 12 米是周姨，走近即可聊聊。', { locale: 'en', translate: t });
    assert.equal(zhouTouchEn, 'Auntie Zhou is about 12 m ahead right. Walk closer to chat.');
    assert.doesNotMatch(zhouTouchEn, /\bE\b/);

    const chenBehindEn = localizeInteractableHint('身后就是陈爹，转身即可聊聊。', { locale: 'en', translate: t });
    assert.equal(chenBehindEn, 'Uncle Chen is right behind you. Turn around to chat.');

    const amanLeftEn = localizeInteractableHint('左侧约 9 米是阿满，走近即可按 E 聊聊。', { locale: 'en', translate: t });
    assert.equal(amanLeftEn, 'Aman is about 9 m to your left. Walk closer and press E to chat.');

    const fallbackEn = localizeInteractableHint('走近一位路人，再按 E 打个招呼。', { locale: 'en', translate: t });
    assert.equal(fallbackEn, EN['走近一位路人，再按 E 打个招呼。']);
    assert.doesNotMatch(fallbackEn, /\p{Script=Han}/u);

    const emptyEn = localizeInteractableHint('附近暂无可互动对象。', { locale: 'en', translate: t });
    assert.equal(emptyEn, EN['附近暂无可互动对象。']);
  } finally {
    setLocale(DEFAULT_LOCALE);
  }
});

test('W6-3: app.mjs allows KeyE fallback when !primary (no-primary) while preserving 5m primary priority and modal guards', async () => {
  const appSrc = await fs.readFile(new URL('../src/app.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(appSrc, /const primary=verifyInteraction\(lastUnifiedInteractionFrame\?\.primary\);\r?\n\s*if\(!primary\)return;/);
  assert.match(appSrc, /if\(!primary\)\{\r?\n\s*const reason=lastInteractionResolution\?\.reason;\r?\n\s*if\(isModalOrShopOpen\(\)\|\|\(reason&&reason!=='no-primary'&&reason!=='missing-frame'\)\)return;/);
  assert.match(appSrc, /if\(primary\.kind==='delivery'\)return tryPrimaryDeliveryInteract\(\);/);
  assert.match(appSrc, /if\(primary\.action==='street-interact'\|\|primary\.action\.startsWith\('fishing-'\)\)return streetAction\('interact',undefined,true,primary\?\.spotId\?\?null\);/);
  assert.match(appSrc, /describeNearestInteractableHint\?\.localize/);
});
