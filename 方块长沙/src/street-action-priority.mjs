/**
 * Pure priority, deduplication, and primary-action helpers for street/venue/seat/held-item controls.
 * Shared by HUD button rendering (`streetControls`) and keyboard (`E`) dispatch (`streetAction`).
 */

const CONSUMABLE_ACTIONS = new Set(['bite', 'night-eat']);

export function isConsumableStreetAction(action) {
  return CONSUMABLE_ACTIONS.has(action);
}

function teaAnchor(button) {
  const menu = button.action === 'tea-menu';
  if (!menu && !(button.action === 'food-counter' && button.value === 'milk-tea')) return null;
  // milk-tea is a product category. Only a menu value can identify a stall.
  const ids = [button.spotId, button.targetId, menu && button.value]
    .filter(id => typeof id === 'string' && id.trim())
    .map(id => id.replace(/^street:/, ''));
  // A stale target must never hide a different shop's counter.
  return ids.length && ids.every(id => id === ids[0]) ? ids[0] : null;
}

/**
 * Deduplicate action descriptors by `action` + `value`, preserving first occurrence order.
 * Anchored tea actions share a per-stall key, with the dedicated menu winning either order.
 * If an earlier entry lacked `key` and a later duplicate carries `key: true`, keep the first
 * descriptor's position while preserving `key: true`.
 */
export function dedupeStreetButtons(buttons = []) {
  const result = [];
  const indexByKey = new Map();
  for (const button of buttons) {
    if (!button || !button.action) continue;
    const anchor = teaAnchor(button);
    const dedupeKey = anchor ? `tea-stall\u0000${anchor}` : `${button.action}\u0000${button.value ?? ''}`;
    if (indexByKey.has(dedupeKey)) {
      const index = indexByKey.get(dedupeKey);
      const existing = result[index];
      if (anchor && existing.action === 'food-counter' && button.action === 'tea-menu') {
        result[index] = { ...button };
      }
      if (existing.key || button.key) result[index].key = true;
      continue;
    }
    indexByKey.set(dedupeKey, result.length);
    result.push({ ...button });
  }
  return result;
}

/**
 * Enforce single primary action (`key: true`) across merged street buttons.
 * When holding a consumable item and not blocked by cooking/ready/toy/fishing/taxi flows,
 * promote `bite` (preferred) or `night-eat` to be the sole `key: true` action while keeping
 * `stand`, `stow`, `venue-*`, `service-shop`, `food-counter`, and `sit` clickable as secondary.
 */
export function applyStreetActionPriority(buttons = [], {
  holdingConsumable = false,
  blocked = false,
} = {}) {
  const deduped = dedupeStreetButtons(buttons);
  if (!deduped.length) return deduped;

  let primaryIndex = -1;
  if (!blocked && holdingConsumable) {
    primaryIndex = deduped.findIndex((btn) => btn.action === 'bite');
    if (primaryIndex < 0) {
      primaryIndex = deduped.findIndex((btn) => btn.action === 'night-eat');
    }
  }
  if (primaryIndex < 0) {
    primaryIndex = deduped.findIndex((btn) => Boolean(btn.key));
    // A nearby service radius must not hijack the actual tea stall candidate.
    if (deduped[primaryIndex]?.action === 'service-shop') {
      const tea = deduped.findIndex(btn => btn.key && btn.action === 'tea-menu');
      if (tea >= 0) primaryIndex = tea;
    }
  }
  if (primaryIndex < 0) {
    const eatIndex = deduped.findIndex((btn) => btn.action === 'night-eat');
    if (eatIndex >= 0) primaryIndex = eatIndex;
  }

  return deduped.map((btn, index) => {
    if (index === primaryIndex) return { ...btn, key: true };
    if (!btn.key) return btn;
    const { key: _drop, ...rest } = btn;
    return rest;
  });
}

/**
 * Return the single primary action button (`key: true`), or null if none.
 */
export function pickPrimaryStreetAction(buttons = []) {
  return buttons.find((btn) => Boolean(btn?.key)) ?? null;
}
