export const CURRENCY = Object.freeze({ id: 'changsha-coin', name: '长沙币' });

function product(name, price, kind, effect, options = {}) {
  return Object.freeze({ name, price, kind, effect: Object.freeze(effect), ...options });
}

export const PRODUCTS = Object.freeze({
  'confetti-cannon': product('彩纸炮', 20, 'consumable',
    { type: 'burst-confetti', particleCount: 48 }),
  'funny-mask': product('滑稽头套', 80, 'wearable',
    { type: 'set-avatar-accessory', accessory: 'funny-mask' }, { slot: 'head' }),
  'hot-milk-tea': product('热奶茶', 8, 'consumable',
    { type: 'apply-drink-status', status: 'warm', durationMs: 30_000 }, { giftable: true }),
  'iced-drink': product('冰饮', 8, 'consumable',
    { type: 'apply-drink-status', status: 'cool', durationMs: 30_000 }, { giftable: true }),
  'bubble-wand': product('泡泡棒', 25, 'reusable',
    { type: 'blow-bubbles', bubbleCount: 12 }),
  'novelty-horn': product('搞怪喇叭', 30, 'reusable',
    { type: 'play-street-sound', sound: 'novelty-horn' }),
  'glow-bracelet': product('发光手环', 35, 'wearable',
    { type: 'set-avatar-accessory', accessory: 'glow-bracelet' }, { slot: 'wrist' }),
  'bouncing-duck-hat': product('弹跳鸭帽', 45, 'wearable',
    { type: 'set-avatar-accessory', accessory: 'bouncing-duck-hat', animation: 'bounce' }, { slot: 'head' }),
});

function activity(name, rewards) {
  return Object.freeze({ name, rewards: Object.freeze(rewards) });
}

// Gameplay supplies a completed run's outcome. Only the catalog sets its payout.
export const ACTIVITIES = Object.freeze({
  'street-stall-order': activity('街头摊位短单', { standard: 15, good: 20, excellent: 25 }),
  'street-skill-challenge': activity('街头技巧挑战', { standard: 20, good: 27, excellent: 35 }),
});
