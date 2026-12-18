import {SURFACE_METRO_EXITS} from './wuyi-metro-exits.mjs';
import {decorateMetroEntrances} from './metro-entrance-render.mjs';
export function decorateSurfaceMetroExits(group,entry,sample,materials,sign,options=null) {
  const size = entry?.terrain?.size ?? 1024;
  const resolvedOptions = options ?? entry?.metroNightGlowOptions ?? null;
  const result = decorateMetroEntrances(group,entry,sample,materials,sign,SURFACE_METRO_EXITS,size,resolvedOptions);
  if (entry && group?.userData && typeof group.userData.updateMetroNightGlow === 'function') {
    entry.updateMetroNightGlow = group.userData.updateMetroNightGlow;
  }
  return result;
}
