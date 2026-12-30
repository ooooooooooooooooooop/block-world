export function initHomeBackdropVideo() {
  return null;
}

const DEFAULT_APP_ENTRY = './src/app.mjs';
const RETRY_KEY = 'block-world:entry-retry';

// Chromium can remember a failed module fetch for the lifetime of a document.
// Retry once in a fresh document. A storage denial must never create a loop.
function recoverModuleFetch(error, doc, win) {
  if (!win || error?.name !== 'TypeError' ||
      !/failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module/i.test(error.message)) return;
  try {
    if (!win.sessionStorage.getItem(RETRY_KEY)) {
      win.sessionStorage.setItem(RETRY_KEY, '1');
      win.location.reload();
      return;
    }
  } catch { /* Private browsing can disable storage. */ }
  const start = doc?.getElementById('start-button');
  if (!start) return;
  const en = doc.documentElement?.lang?.startsWith('en');
  const status = doc.getElementById('welcome-boot-status');
  if (status) status.textContent = en ? 'Could not load the world.' : '世界加载失败。';
  start.textContent = en ? 'Retry' : '重新加载';
  start.disabled = false;
  start.addEventListener('click', event => {
    event.stopImmediatePropagation();
    win.location.reload();
  }, {capture: true, once: true});
}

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

  let started = false;
  let cancelled = false;
  let resolveBoot;
  let rejectBoot;
  const bootPromise = new Promise((resolve, reject) => {
    resolveBoot = resolve;
    rejectBoot = reject;
  });
  bootPromise.then(() => {
    try { win?.sessionStorage.removeItem(RETRY_KEY); } catch { /* optional storage */ }
  }, error => recoverModuleFetch(error, doc, win));

  const startNow = () => {
    if (started || cancelled) return bootPromise;
    started = true;
    Promise.resolve()
      .then(() => loadModule(appEntry))
      .then(resolveBoot, rejectBoot);
    return bootPromise;
  };

  startNow();

  return {
    started: () => started,
    startNow,
    cancel() {
      cancelled = true;
    },
    promise: () => bootPromise,
  };
}

if (typeof document !== 'undefined') {
  const boot = scheduleAppBoot();
  const welcome = document.getElementById('welcome');
  const start = document.getElementById('start-button');
  if (welcome && start) {
    // The shell can queue an entry before the full app has installed its handler.
    start.disabled = false;
    let queued = false;
    start.addEventListener('click', () => {
      boot?.startNow?.();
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

globalThis.__BW_BUNDLE_REV__ = 'r3-2';
