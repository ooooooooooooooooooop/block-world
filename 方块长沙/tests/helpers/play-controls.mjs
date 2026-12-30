// Exercise the current phone and the game's keyboard bindings. The former
// toolbar is hidden even on desktop. Phone settings has several tabs.
export async function openPlayTool(page, tool, activate = selector => page.locator(selector).click()) {
  const key = {journey: 'b', guide: 'n', tasks: 'j'}[tool];
  if (key) {
    await page.locator('#phone-toggle').waitFor();
    await page.keyboard.press(key);
    return;
  }
  if (!['settings', 'album', 'camera'].includes(tool)) throw new Error('Unknown tool ' + tool);
  await activate('#phone-toggle');
  const app = tool === 'settings' ? 'settings' : 'album';
  await activate('#smartphone-shell [data-phone-app="' + app + '"]');
  const action = tool === 'settings' ? 'game-settings' : tool;
  await activate('#phone-app-content [data-phone-action="' + action + '"]');
}

// Only use for actions on the current tile. Offline and streaming checks
// separately require the entire background queue to finish.
export function waitForLocalGround(page, timeout) {
  return page.waitForFunction(() => {
    const w = window.__game?.world;
    const s = w?.getState();
    return Boolean(s?.activeChunks > 0 && !s.blocked && w.getStandingSupport(s)
      && !document.querySelector('#welcome:not([hidden])'));
  }, undefined, {timeout});
}

// Authored doors open when the player walks through the threshold. The door
// normal points outward while the player's forward axis points along -Z.
export async function walkIntoVenue(page, venueId) {
  const reached = await page.evaluate(async id => {
    const {VENUES} = await import('/src/venue-registry.mjs');
    const {x, z, yaw} = VENUES.find(v => v.id === id).door;
    return window.__game.world.restore({x:x + Math.sin(yaw), z:z + Math.cos(yaw), yaw:-yaw});
  }, venueId);
  if (!reached) throw new Error('Cannot reach door ' + venueId);
  await waitForLocalGround(page);
  await page.locator('#world').focus();
  await page.keyboard.down('w');
  try {
    await page.waitForFunction(id => {
      const portal = window.__game.world.getVenueInteraction();
      return portal?.inside && portal.venue.id === id;
    }, venueId);
  } finally {
    await page.keyboard.up('w');
  }
}
