// Authored presentation shared by cities. IDs occupy the binary fraction of
// the existing atlas tile attribute. The integer tile and wall bits stay intact.
export const FACADE_VISUAL_RECIPES=Object.freeze({
  office:Object.freeze({id:1,axis:'x',edge:.045,width:.036,inset:.095,relief:.29,roomWidth:.70}),
  commercial:Object.freeze({id:2,axis:'y',edge:.125,width:.055,inset:.205,relief:.33,roomWidth:.70}),
  residential:Object.freeze({id:3,axis:'y',edge:.225,width:.027,inset:.285,relief:.20,roomWidth:.22}),
  civic:Object.freeze({id:4,axis:'x',edge:.265,width:.026,inset:.33,relief:.14,roomWidth:.18}),
});
export const FACADE_VISUAL_TILE_SCALE=16;
export const FACADE_VISUAL_TRIM=Object.freeze({planter:5,sourceLedge:6});
export const FACADE_VISUAL_QUALITY=Object.freeze({low:0,medium:1,high:2});
export const ROOF_VISUAL_RECIPE=Object.freeze({
  shortSide:12,area:220,clearance:.35,greenFraction:3,
  planterColor:0x777d6d,greenColors:Object.freeze([0x698c4e,0x396745]),
  basis:'authored-default',
});

export function sharedFacadeRecipe(family){
  if(family==='house')return FACADE_VISUAL_RECIPES.residential;
  return Object.hasOwn(FACADE_VISUAL_RECIPES,family)?FACADE_VISUAL_RECIPES[family]:null;
}
