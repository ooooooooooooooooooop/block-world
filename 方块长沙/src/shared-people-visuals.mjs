const recipe = (id, hem, collar, cuff, crown, sole, umbrella, stride) => Object.freeze({
  id, hem, collar, cuff, crown, sole, umbrella, stride,
});

export const PEOPLE_VISUALS = Object.freeze([
  recipe('commuter-jacket', .080, .154, .086, .028, 0x8e8274, 0x397584, .93),
  recipe('relaxed-hoodie', .049, .208, .096, .035, 0xc3b7ac, 0x715166, .88),
  recipe('light-sport', .035, .141, .079, .018, 0xc8d0c3, 0x34576f, 1.08),
  recipe('casual-shirt', .063, .183, .083, .025, 0x847d70, 0x88703f, 1),
]);

const TOP_RECIPES = Object.freeze([3, 0, 0, 2, 0, 1, 3, 3, 1, 2]);

export function peopleVisual({ top, seed = 0 } = {}) {
  return PEOPLE_VISUALS[TOP_RECIPES[top] ?? ((Math.trunc(seed) >>> 0) % PEOPLE_VISUALS.length)];
}
