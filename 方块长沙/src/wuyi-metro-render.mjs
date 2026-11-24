import {SURFACE_METRO_EXITS} from './wuyi-metro-exits.mjs';
import {decorateMetroEntrances} from './metro-entrance-render.mjs';
export function decorateSurfaceMetroExits(group,entry,sample,materials,sign) {
  return decorateMetroEntrances(group,entry,sample,materials,sign,SURFACE_METRO_EXITS);
}
