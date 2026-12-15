export const CURRENCY = Object.freeze({ id: 'changsha-coin', name: '长沙币' });

function product(name, price, kind, effect, options = {}) {
  return Object.freeze({ name, price, kind, effect: Object.freeze(effect), ...options });
}

export const DEFAULT_FISHING_LOADOUT = Object.freeze({
  rodSku: 'basic-rod',
  baitSku: 'plain-bait',
});

export const FISHING_RODS = Object.freeze({
  'basic-rod': product('基础竿', 0, 'fishing-rod',
    { type: 'fishing-rod', surgeMultiplier: 1, reelSpeedMultiplier: 1, lineControlMultiplier: 1 }),
  'elastic-rod': product('弹性竿', 98, 'fishing-rod',
    { type: 'fishing-rod', surgeMultiplier: 0.78, reelSpeedMultiplier: 0.9, lineControlMultiplier: 1 }),
  'carbon-rod': product('碳素竿', 198, 'fishing-rod',
    { type: 'fishing-rod', surgeMultiplier: 1.12, reelSpeedMultiplier: 1.25, lineControlMultiplier: 1.15 }),
});

export const FISHING_BAITS = Object.freeze({
  'plain-bait': product('普通饵', 0, 'fishing-bait', { type: 'fishing-bait' }),
  'quick-bait': product('快口饵', 10, 'fishing-bait',
    { type: 'fishing-bait', waitMultiplier: 0.75 }),
  'large-fish-bait': product('大鱼饵', 15, 'fishing-bait',
    { type: 'fishing-bait', largeFishOddsMultiplier: 1.6 }),
  'surge-fish-bait': product('急冲鱼饵', 12, 'fishing-bait',
    { type: 'fishing-bait', preferredFightPattern: 'surge', preferredFightOddsMultiplier: 1.8 }),
});

export const PRODUCTS = Object.freeze({
  'confetti-cannon': product('彩纸炮', 15, 'consumable',
    { type: 'burst-confetti', particleCount: 48 }),
  'funny-mask': product('滑稽头套', 48, 'wearable',
    { type: 'set-avatar-accessory', accessory: 'funny-mask' }, { slot: 'head' }),
  'hot-milk-tea': product('鲜奶茶', 16, 'consumable',
    { type: 'apply-drink-status', status: 'warm', durationMs: 30_000 }, { giftable: true }),
  'iced-drink': product('冰饮', 15, 'consumable',
    { type: 'apply-drink-status', status: 'cool', durationMs: 30_000 }, { giftable: true }),
  'bubble-wand': product('泡泡棒', 18, 'reusable',
    { type: 'blow-bubbles', bubbleCount: 12 }),
  'novelty-horn': product('搞怪喇叭', 25, 'reusable',
    { type: 'play-street-sound', sound: 'novelty-horn' }),
  'glow-bracelet': product('发光手环', 12, 'wearable',
    { type: 'set-avatar-accessory', accessory: 'glow-bracelet' }, { slot: 'wrist' }),
  'bouncing-duck-hat': product('弹跳鸭帽', 35, 'wearable',
    { type: 'set-avatar-accessory', accessory: 'bouncing-duck-hat', animation: 'bounce' }, { slot: 'head' }),
  ...FISHING_RODS,
  ...FISHING_BAITS,
});

function activity(name, rewards) {
  return Object.freeze({ name, rewards: Object.freeze(rewards) });
}

// Gameplay supplies a completed run's outcome. Only the catalog sets its payout.
export const ACTIVITIES = Object.freeze({
  'street-stall-order': activity('街头摊位短单', { standard: 15, good: 20, excellent: 25 }),
  'street-skill-challenge': activity('街头技巧挑战', { standard: 20, good: 27, excellent: 35 }),
});
