export function initHomeBackdropVideo() {
  return null;
}

const DEFAULT_APP_ENTRY = './src/app.mjs';

function resolveAppEntry(doc) {
  const script = doc?.querySelector?.('script[data-app-entry]') ?? null;
  const entry = script?.dataset?.appEntry || script?.getAttribute?.('data-app-entry') || '';
  return entry.trim() || null;
}

export function scheduleAppBoot({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  appEntry = resolveAppEntry(doc),
  importFn = null,
} = {}) {
  if (!appEntry) return null;

  const loadModule = importFn ?? (entry => {
    if (entry === DEFAULT_APP_ENTRY) return import('./app.mjs');
    const base = doc?.baseURI || win?.location?.href || import.meta.url;
    return import(new URL(entry, base).href);
  });

  const started = true;
  const bootPromise = Promise.resolve().then(() => loadModule(appEntry));
  bootPromise.catch?.(() => {});

  return {
    started: () => started,
    cancel() {},
    promise: () => bootPromise,
  };
}

if (typeof document !== 'undefined') {
  scheduleAppBoot();
  const welcome = document.getElementById('welcome');
  const start = document.getElementById('start-button');
  if (welcome && start) {
    let queued = false;
    start.addEventListener('click', () => {
      if (start.onclick || queued) return;
      queued = true;
      const status = document.getElementById('welcome-boot-status');
      if (status) status.textContent = '正在准备街区…';
      const observer = new MutationObserver(() => {
        if (!queued || !start.onclick || start.disabled) return;
        queued = false;
        observer.disconnect();
        start.click();
      });
      observer.observe(welcome, {
        subtree: true,
        attributes: true,
        attributeFilter: ['data-boot-state', 'data-scene-ready', 'disabled', 'aria-busy'],
      });
    });
  }
}
