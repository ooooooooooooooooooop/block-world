const MAX_EVENTS = 10;
const MAX_REPORT_BYTES = 4096;
const encoder = new TextEncoder();

const eventSummaries = new Map([
  ['error', 'Page error'],
  ['unhandledrejection', 'Unhandled promise rejection'],
  ['worker', 'Worker failure'],
  ['contextlost', 'Graphics context lost'],
  ['storage', 'Storage operation failed'],
]);
const errorSummaries = new Map([
  ['AbortError', 'Operation aborted'],
  ['DataCloneError', 'Data could not be cloned'],
  ['Error', ''],
  ['InvalidStateError', 'Operation unavailable in current state'],
  ['NetworkError', 'Network request failed'],
  ['NotAllowedError', 'Operation denied'],
  ['QuotaExceededError', 'Storage quota exceeded'],
  ['RangeError', 'Value outside allowed range'],
  ['ReferenceError', 'Unresolved reference'],
  ['SecurityError', 'Operation blocked by browser security'],
  ['SyntaxError', 'Invalid syntax'],
  ['TypeError', 'Invalid type or operation'],
]);
const qualities = ['auto', 'low', 'medium', 'high'];
const activities = [
  'walk', 'indoor', 'fishing', 'driving', 'driver_job', 'passenger', 'test_drive', 'delivery', 'carpool',
];
const swStates = [
  'unsupported', 'disabled', 'unregistered', 'registering', 'registered', 'installing', 'installed',
  'waiting', 'activating', 'activated', 'redundant', 'active', 'controlled', 'uncontrolled', 'error',
];
const stages = ['sim', 'present', 'chunks', 'render', 'ui'];

function matchingString(value, pattern) {
  return typeof value === 'string' && pattern.test(value) ? value : undefined;
}

function finiteNumber(value) {
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

function selectNumbers(source, keys) {
  return Object.fromEntries(keys.flatMap(key => {
    const value = finiteNumber(source?.[key]);
    return value === undefined ? [] : [[key, value]];
  }));
}

function summarizeFrames(metrics) {
  if (!metrics) return undefined;
  const stats = value => selectNumbers(value, ['count', 'p50', 'p95', 'p99', 'max']);
  const report = selectNumbers(metrics, ['frameCount', 'maxTaskAgeMs', 'longTaskCount', 'crossChunkSpikes']);
  for (const key of ['frameIntervalMs', 'queuedMs', 'chunkSliceMs', 'chunkFrameTotalMs']) {
    if (metrics[key] != null) report[key] = stats(metrics[key]);
  }
  for (const key of ['stageMs', 'overflowMs']) {
    if (metrics[key] != null) {
      report[key] = Object.fromEntries(stages.filter(stage => metrics[key][stage] != null)
        .map(stage => [stage, stats(metrics[key][stage])]));
    }
  }
  return report;
}

function roundWorldPosition(position) {
  function round(value) {
    if (!Number.isFinite(value)) return undefined;
    const rounded = Math.sign(value) * Math.round(Math.abs(value) / 10) * 10;
    return Number.isFinite(rounded) ? rounded : undefined;
  }
  const x = round(position?.x);
  const z = round(position?.z);
  return x === undefined || z === undefined ? undefined : { x, z };
}

function summarizePlatform(hint) {
  if (typeof hint !== 'string' || hint.length > 1024) return undefined;
  const label = matchingString(hint, /^(?:iOS|Android|Windows|macOS|Linux|ChromeOS) (?:Safari|Chrome|Firefox|Edge|Opera|Samsung Internet) [1-9]\d{0,3}$/);
  if (label) return label;

  const platform = /\b(?:iPhone|iPad|iPod)\b/i.test(hint) ? 'iOS'
    : /\bAndroid\b/i.test(hint) ? 'Android'
    : /\bWindows\b/i.test(hint) ? 'Windows'
    : /\bCrOS\b/i.test(hint) ? 'ChromeOS'
    : /\bMacintosh\b/i.test(hint) ? 'macOS'
    : /\bLinux\b/i.test(hint) ? 'Linux' : undefined;
  if (!platform) return undefined;

  const browsers = [
    ['Edge', /\b(?:Edg|EdgA|EdgiOS)\/([1-9]\d{0,3})(?=\.|\s|$)/i],
    ['Opera', /\bOPR\/([1-9]\d{0,3})(?=\.|\s|$)/i],
    ['Samsung Internet', /\bSamsungBrowser\/([1-9]\d{0,3})(?=\.|\s|$)/i],
    ['Firefox', /\b(?:Firefox|FxiOS)\/([1-9]\d{0,3})(?=\.|\s|$)/i],
    ['Chrome', /\b(?:Chrome|CriOS)\/([1-9]\d{0,3})(?=\.|\s|$)/i],
    ['Safari', /\bVersion\/([1-9]\d{0,3})(?=\.|\s|$).*\bSafari\//i],
  ];
  for (const [browser, pattern] of browsers) {
    const major = pattern.exec(hint)?.[1];
    if (major) return `${platform} ${browser} ${major}`;
  }
  return platform;
}

function describeError(error) {
  try {
    const name = error?.name;
    const message = typeof error === 'string' ? error : error?.message;
    // Browser errors can embed arbitrary app data. Match known symptoms and emit fixed text.
    if (typeof message === 'string') {
      if (/^(?:TypeError: )?(?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource)\b/i.test(message)) {
        return { code: 'NetworkError', summary: 'Network request failed' };
      }
      if (/^Script error\.?$/i.test(message)) {
        return { code: 'ScriptError', summary: 'Browser hid script error details' };
      }
    }
    if (errorSummaries.has(name)) return { code: name, summary: errorSummaries.get(name) };
  } catch {
    // Rejection reasons can be arbitrary objects, including throwing getters.
  }
  return { code: 'UnknownError' };
}

export function createBetaDiagnostics({ buildInfo, now = () => performance.now() } = {}) {
  const startedAt = now();
  const events = [];
  const windowBindings = new WeakMap();
  const build = {
    version: matchingString(buildInfo?.version, /^v?\d{1,5}(?:\.\d{1,5}){1,2}(?:-(?:alpha|beta|rc|dev)(?:\.\d{1,5})?)?$/),
    commit: matchingString(buildInfo?.commit, /^[a-f\d]{7,64}$/i),
  };

  // Worker and caught storage failures can be recorded at their existing error handlers.
  function recordEvent(type, error) {
    if (!eventSummaries.has(type)) return;
    const { code, summary } = describeError(error);
    const elapsed = Math.floor((now() - startedAt) / 1000);
    events.push({ type, code, summary: summary || eventSummaries.get(type), atSeconds: finiteNumber(elapsed) ?? 0 });
    if (events.length > MAX_EVENTS) events.shift();
  }

  function attachWindowListeners(win) {
    if (windowBindings.has(win)) return windowBindings.get(win);
    const listeners = {
      error: event => recordEvent('error', event.error ?? event.message),
      unhandledrejection: event => recordEvent('unhandledrejection', event.reason),
      workererror: event => recordEvent('worker', event.error ?? event.message),
      webglcontextlost: () => recordEvent('contextlost'),
      contextlost: () => recordEvent('contextlost'),
      storageerror: event => recordEvent('storage', event.error ?? event.message),
    };
    const capture = { capture: true };
    for (const [type, listener] of Object.entries(listeners)) win.addEventListener(type, listener, capture);
    function detach() {
      if (windowBindings.get(win) !== detach) return;
      for (const [type, listener] of Object.entries(listeners)) win.removeEventListener(type, listener, capture);
      windowBindings.delete(win);
    }
    windowBindings.set(win, detach);
    return detach;
  }

  function buildReport({
    viewport, dpr, requestedQuality, activeQuality, playerPos, chunkId, activityMode,
    frameMetrics, residentChunks, swState, platformHint,
  } = {}) {
    const report = {
      build,
      platform: summarizePlatform(platformHint),
      viewport: viewport ? selectNumbers(viewport, ['width', 'height']) : undefined,
      dpr: finiteNumber(dpr),
      requestedQuality: qualities.includes(requestedQuality) ? requestedQuality : undefined,
      activeQuality: qualities.includes(activeQuality) ? activeQuality : undefined,
      playerPos: roundWorldPosition(playerPos),
      chunkId: matchingString(chunkId, /^-?\d{1,6}_-?\d{1,6}$/),
      activityMode: activities.includes(activityMode) ? activityMode : undefined,
      frameMetrics: summarizeFrames(frameMetrics),
      residentChunks: Number.isSafeInteger(residentChunks) ? finiteNumber(residentChunks) : undefined,
      swState: swStates.includes(swState) ? swState : undefined,
      events: events.slice(),
    };
    let text = JSON.stringify(report);
    for (let index = 0; index < report.events.length && encoder.encode(text).length > MAX_REPORT_BYTES; index++) {
      const { type, code, atSeconds } = report.events[index];
      report.events[index] = { type, code, atSeconds };
      text = JSON.stringify(report);
    }
    while (encoder.encode(text).length > MAX_REPORT_BYTES && report.events.length) {
      report.events.shift();
      text = JSON.stringify(report);
    }
    return text;
  }

  return { recordEvent, attachWindowListeners, buildReport };
}

export async function copyDiagnosticsReport(text, options = {}) {
  try {
    const { clipboard = globalThis.navigator?.clipboard } = options;
    await clipboard.writeText(text);
    return { ok: true };
  } catch {
    return { ok: false, fallbackSelectable: true, text };
  }
}
