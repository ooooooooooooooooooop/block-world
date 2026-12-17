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

export const NPC_STREET_ACCESSORIES = Object.freeze([
  'milk-tea-bag',
  'folded-umbrella',
  'delivery-helmet',
  'sun-hat',
]);

export function npcStreetAccessory(seed = 0) {
  let h = (Math.trunc(Number(seed) || 0) + 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x21f0aaad) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x735a2d97) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  const bucket = h % 100;
  if (bucket >= 20) return null;
  return NPC_STREET_ACCESSORIES[bucket % NPC_STREET_ACCESSORIES.length];
}

const HAIR = ['#372822','#342F31','#644131','#342B2B','#5E5350','#805644','#B4A49B'];
const TOP = ['#488587','#B66855','#758156','#3C5779','#B78E60','#816D93','#4A6976','#B66E82'];
const PANTS = ['#343C4E','#53483D','#4E5744','#514C64','#786A5D','#334C58'];
const FRAMES = ['#3B322C','#52414A','#263D4D','#716456'];

export function citizenAppearance(seed, appearance = {}) {
  let state = Math.trunc(seed) >>> 0;
  const roll = (min,max) => {
    state = (state+0x9e3779b9)>>>0;
    let value = Math.imul(state^(state>>>16),0x21f0aaad);
    value = Math.imul(value^(value>>>15),0x735a2d97);
    return min+((value^(value>>>15))>>>0)%(max-min+1);
  };
  const choose = values => values[roll(0,values.length-1)];
  const bodyMorph = {
    height:roll(150,196),build:roll(-85,85),shoulders:roll(-75,75),head:roll(-55,55),legs:roll(-65,65),
  };
  const generated = {
    style:roll(0,5), skin:roll(0,5), greyTemples:roll(0,4)===0 ? roll(42,92)/100 : 0,
    frames:roll(0,3)===0 ? choose(FRAMES) : null,
    beard:roll(0,3)===0,
    streetAccessory:npcStreetAccessory(seed),
  };
  const customColors={hair:choose(HAIR),shirt:choose(TOP),bottoms:choose(PANTS)};
  return {...generated,...appearance,bodyMorph:{...bodyMorph,...appearance.bodyMorph},
    customColors:{...customColors,...appearance.customColors}};
}
