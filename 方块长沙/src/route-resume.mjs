export function resumeDestination(saved, exploration, pois) {
  if (saved.journey?.explorationV1?.active?.paused === false) {
    const stop = exploration.go();
    return stop ? {...stop.destination, itineraryStopKey:stop.key} : null;
  }
  if (saved.routeItineraryStopKey || !saved.routePoiId) return null;
  return pois.find(poi => poi.id === saved.routePoiId && poi.world) ?? null;
}

export async function planCurrentRoute({prepare, plan, isCurrent}) {
  await prepare();
  // Cold restores can finish streaming nearby geometry during the first plan.
  for (let attempt = 1; isCurrent(); attempt++) {
    try {
      const result = await plan(isCurrent);
      return isCurrent() ? result : null;
    } catch (error) {
      if (!isCurrent()) return null;
      if (error.message !== 'navigation-environment-changed' || attempt === 3) throw error;
    }
  }
  return null;
}
