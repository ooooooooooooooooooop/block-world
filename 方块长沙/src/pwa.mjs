function seedFirstVisit(workers, timing, Observer) {
  if (!Observer || !timing) return;
  const controlledAt = timing.now();
  // Buffered entries include resources fetched before the first worker took control.
  const observer = new Observer(list => {
    const urls = list.getEntries()
      .filter(entry => entry.startTime < controlledAt && (!entry.responseStatus || entry.responseStatus === 200))
      .map(entry => entry.name);
    if (urls.length) workers.controller?.postMessage({type: 'seed-offline', urls});
  });
  observer.observe({type: 'resource', buffered: true});
  // Allow requests that were already in flight when control changed to finish.
  setTimeout(() => observer.disconnect(), 30_000);
}

export async function registerOffline(environment = globalThis) {
  try {
    const workers = environment.navigator?.serviceWorker;
    if (!environment.isSecureContext || !workers) return;
    const wasControlled = Boolean(workers.controller);
    await workers.register('./sw.js', {updateViaCache: 'none'});
    if (wasControlled) return;
    const seed = () => seedFirstVisit(workers, environment.performance, environment.PerformanceObserver);
    if (workers.controller) seed();
    else workers.addEventListener('controllerchange', seed, {once: true});
  } catch {
    // Offline support is optional on hosts where registration is unavailable.
  }
}
