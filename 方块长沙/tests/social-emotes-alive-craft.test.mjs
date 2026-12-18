import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  EMOTES,
  evaluateSocialEmoteReaction,
} from '../src/social-emotes.mjs';

function assertValidReactionShape(reaction) {
  assert.equal(typeof reaction, 'object');
  assert.ok(reaction !== null);
  assert.equal(typeof reaction.bubbleZh, 'string');
  assert.ok(reaction.bubbleZh.trim().length > 0, 'bubbleZh must be non-empty');
  assert.equal(typeof reaction.bubbleEn, 'string');
  assert.ok(reaction.bubbleEn.trim().length > 0, 'bubbleEn must be non-empty');
  assert.equal(typeof reaction.warmthBoost, 'number');
  assert.ok(
    Number.isFinite(reaction.warmthBoost) && reaction.warmthBoost >= 0 && reaction.warmthBoost <= 1,
    `warmthBoost out of [0, 1]: ${reaction.warmthBoost}`,
  );
  assert.equal(typeof reaction.gestureVariant, 'string');
  assert.ok(reaction.gestureVariant.trim().length > 0, 'gestureVariant must be non-empty');
  assert.equal(typeof reaction.sharedUmbrella, 'boolean');
}

test('holding a drink while clinking cups triggers exclusive Xiang River toast variant', () => {
  const riverToast = evaluateSocialEmoteReaction({
    emoteId: 'cheers-clink',
    hour: 19.05,
    weather: 'clear',
    holdingDrink: true,
    nearWaterfront: true,
    partnerPresent: true,
  });
  assertValidReactionShape(riverToast);
  assert.equal(riverToast.gestureVariant, 'drink-toast-river-breeze');
  assert.equal(riverToast.sharedUmbrella, false);
  assert.ok(riverToast.bubbleZh.includes('敬湘江晚风'));
  assert.ok(riverToast.bubbleZh.includes('干杯！'));
  assert.ok(/cheers/i.test(riverToast.bubbleEn));
  assert.ok(riverToast.warmthBoost >= 0.35);

  const daytimeStreetToast = evaluateSocialEmoteReaction({
    emoteId: 'cheers',
    hour: 14,
    weather: 'clear',
    holdingDrink: true,
    nearWaterfront: false,
    partnerPresent: false,
  });
  assertValidReactionShape(daytimeStreetToast);
  assert.equal(daytimeStreetToast.gestureVariant, 'drink-toast-street');
  assert.ok(daytimeStreetToast.bubbleZh.includes('干杯！'));
  assert.ok(riverToast.warmthBoost > daytimeStreetToast.warmthBoost);
});

test('rainy weather with a partner triggers shared umbrella flag and warm Changsha bubble', () => {
  const rainPartner = evaluateSocialEmoteReaction({
    emoteId: 'wave',
    hour: 20,
    weather: 'rain',
    holdingDrink: false,
    nearWaterfront: false,
    partnerPresent: true,
  });
  assertValidReactionShape(rainPartner);
  assert.equal(rainPartner.sharedUmbrella, true);
  assert.equal(rainPartner.gestureVariant, 'shared-umbrella-rain');
  assert.ok(rainPartner.bubbleZh.includes('同撑一把伞'));
  assert.ok(/umbrella/i.test(rainPartner.bubbleEn));

  const rainPartnerToast = evaluateSocialEmoteReaction({
    emoteId: 'cheers-clink',
    hour: 19.5,
    weather: 'drizzle',
    holdingDrink: true,
    nearWaterfront: true,
    partnerPresent: true,
  });
  assertValidReactionShape(rainPartnerToast);
  assert.equal(rainPartnerToast.sharedUmbrella, true);
  assert.equal(rainPartnerToast.gestureVariant, 'shared-umbrella-toast');
  assert.ok(rainPartnerToast.bubbleZh.includes('同撑一把伞'));
  assert.ok(rainPartnerToast.bubbleZh.includes('干杯！'));
  assert.ok(rainPartnerToast.warmthBoost >= rainPartner.warmthBoost);

  const rainSolo = evaluateSocialEmoteReaction({
    emoteId: 'wave',
    hour: 20,
    weather: 'rain',
    holdingDrink: false,
    nearWaterfront: false,
    partnerPresent: false,
  });
  assertValidReactionShape(rainSolo);
  assert.equal(rainSolo.sharedUmbrella, false);
  assert.equal(rainSolo.gestureVariant, 'rainy-street-solo');
  assert.ok(rainPartner.warmthBoost > rainSolo.warmthBoost);
});

test('19.05h Xiang River waterfront wave and breeze emotes trigger riverside evening atmosphere', () => {
  const riverWave = evaluateSocialEmoteReaction({
    emoteId: 'wave',
    hour: 19.05,
    weather: 'clear',
    holdingDrink: false,
    nearWaterfront: true,
    partnerPresent: false,
  });
  assertValidReactionShape(riverWave);
  assert.equal(riverWave.gestureVariant, 'waterfront-evening-breeze');
  assert.equal(riverWave.sharedUmbrella, false);
  assert.ok(riverWave.bubbleZh.includes('江边晚风刚好'));
  assert.ok(/evening breeze/i.test(riverWave.bubbleEn));

  const riverBreathWithFriend = evaluateSocialEmoteReaction({
    emoteId: 'deep-breath',
    hour: 19.05,
    weather: 'clear',
    holdingDrink: false,
    nearWaterfront: true,
    partnerPresent: true,
  });
  assertValidReactionShape(riverBreathWithFriend);
  assert.equal(riverBreathWithFriend.gestureVariant, 'waterfront-evening-breeze');
  assert.ok(riverBreathWithFriend.bubbleZh.includes('江边晚风刚好'));
  assert.ok(riverBreathWithFriend.warmthBoost > riverWave.warmthBoost);
});

test('Changsha local flavor and street time-of-day reactions produce vivid bilingual output', () => {
  const yaode = evaluateSocialEmoteReaction({ emoteId: 'yaode', hour: 15, partnerPresent: true });
  assertValidReactionShape(yaode);
  assert.equal(yaode.gestureVariant, 'changsha-yaode');
  assert.ok(yaode.bubbleZh.includes('要得'));

  const slurp = evaluateSocialEmoteReaction({ emoteId: 'slurp-noodles', hour: 8 });
  assertValidReactionShape(slurp);
  assert.equal(slurp.gestureVariant, 'changsha-slurp');
  assert.ok(slurp.bubbleZh.includes('嗦'));

  const lateNight = evaluateSocialEmoteReaction({ emoteId: 'nod', hour: 23.5, weather: 'clear' });
  assertValidReactionShape(lateNight);
  assert.equal(lateNight.gestureVariant, 'night-market-greet');

  const morning = evaluateSocialEmoteReaction({ emoteId: 'wave', hour: 7.5, weather: 'clear' });
  assertValidReactionShape(morning);
  assert.equal(morning.gestureVariant, 'morning-street-greet');
});

test('abnormal inputs (NaN, null, undefined, non-object, unknown emote) fall back safely', () => {
  const cases = [
    undefined,
    null,
    NaN,
    'wave',
    42,
    {},
    {
      emoteId: NaN,
      hour: NaN,
      weather: null,
      holdingDrink: undefined,
      nearWaterfront: null,
      partnerPresent: NaN,
    },
    {
      emoteId: null,
      hour: Infinity,
      weather: undefined,
      holdingDrink: false,
      nearWaterfront: false,
      partnerPresent: false,
    },
    {
      emoteId: 'nonexistent-emote',
      hour: -Infinity,
      weather: '   ',
    },
  ];

  for (const input of cases) {
    const res = evaluateSocialEmoteReaction(input);
    assertValidReactionShape(res);
    assert.equal(res.sharedUmbrella, false);
  }
});

test('product constitution redlines: zero PointLight/rAF and zero tourist/tutorial copy', () => {
  const source = readFileSync(new URL('../src/social-emotes.mjs', import.meta.url), 'utf8');
  for (const forbidden of ['PointLight', 'requestAnimationFrame', 'setInterval', 'setTimeout']) {
    assert.equal(source.includes(forbidden), false, `forbidden token found: ${forbidden}`);
  }
  const forbiddenCopy = ['打卡', '明信片', '印章', '教程', '导览', '游客', '漫游', '旅游'];
  for (const word of forbiddenCopy) {
    assert.equal(source.includes(word), false, `forbidden copy found in source: ${word}`);
  }

  for (const emote of EMOTES) {
    const res = evaluateSocialEmoteReaction({
      emoteId: emote.id,
      hour: 19.05,
      weather: 'clear',
      nearWaterfront: true,
      partnerPresent: true,
    });
    assertValidReactionShape(res);
    for (const word of forbiddenCopy) {
      assert.equal(res.bubbleZh.includes(word), false, `forbidden copy in ${emote.id}: ${word}`);
    }
  }
});
