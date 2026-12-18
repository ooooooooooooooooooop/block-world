export function initHomeBackdropVideo({
  doc = typeof document !== 'undefined' ? document : null,
  win = typeof window !== 'undefined' ? window : null,
  setTimeoutFn = setTimeout,
  clearTimeoutFn = clearTimeout,
  MutationObserverCtor = typeof MutationObserver !== 'undefined' ? MutationObserver : null,
} = {}) {
  const welcome = doc?.getElementById?.('welcome');
  const video = doc?.getElementById?.('home-backdrop-video');
  if (!welcome || !video) return null;

  const reducedMotionQuery = win?.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null;
  const isPortrait = Boolean(win?.matchMedia?.('(max-width: 800px) and (orientation: portrait)')?.matches);
  const portraitSrc = video.dataset?.srcPortrait || video.getAttribute?.('data-src-portrait') || '';
  const landscapeSrc = video.dataset?.srcLandscape || video.getAttribute?.('data-src-landscape') || '';
  const chosenSrc = (isPortrait ? portraitSrc : landscapeSrc) || landscapeSrc || portraitSrc;
  if (!chosenSrc) return {active: false, reason: 'missing-src', disconnect() {}};

  let reducedMotion = Boolean(reducedMotionQuery?.matches);
  let failed = false;
  let pauseTimer = null;

  const clearPauseTimer = () => {
    if (pauseTimer !== null) {
      clearTimeoutFn(pauseTimer);
      pauseTimer = null;
    }
  };

  const isWelcomeHidden = () => Boolean(welcome.hidden);
  const isSceneReady = () => welcome.dataset?.sceneReady === 'true';

  const safePlay = () => {
    if (failed || reducedMotion) return;
    try {
      const result = video.play?.();
      result?.catch?.(() => {});
    } catch {
      // Ignore autoplay rejections or playback errors.
    }
  };

  const safePause = () => {
    try {
      video.pause?.();
    } catch {
      // Ignore pause errors on detached or mock elements.
    }
  };

  const stopForReducedMotion = () => {
    clearPauseTimer();
    safePause();
    video.removeAttribute?.('src');
    video.load?.();
    video.hidden = true;
  };

  const onError = () => {
    failed = true;
    clearPauseTimer();
    video.hidden = true;
    if (video.style) video.style.display = 'none';
    safePause();
  };
  video.addEventListener?.('error', onError);

  const syncPlayback = () => {
    if (failed) return;
    if (reducedMotion) {
      stopForReducedMotion();
      return;
    }
    if (isWelcomeHidden()) {
      clearPauseTimer();
      safePause();
      return;
    }
    if (isSceneReady()) {
      if (pauseTimer === null) {
        pauseTimer = setTimeoutFn(() => {
          pauseTimer = null;
          if (isSceneReady() || isWelcomeHidden()) safePause();
        }, 650);
      }
      return;
    }
    clearPauseTimer();
    video.hidden = false;
    video.muted = true;
    video.playsInline = true;
    if (!video.src) video.src = chosenSrc;
    if (video.paused !== false) safePlay();
  };

  const onReducedMotionChange = event => {
    reducedMotion = Boolean(event?.matches ?? reducedMotionQuery?.matches);
    syncPlayback();
  };
  if (typeof reducedMotionQuery?.addEventListener === 'function') {
    reducedMotionQuery.addEventListener('change', onReducedMotionChange);
  } else if (typeof reducedMotionQuery?.addListener === 'function') {
    reducedMotionQuery.addListener(onReducedMotionChange);
  }

  video.muted = true;
  video.playsInline = true;
  if (!reducedMotion && !isWelcomeHidden() && !isSceneReady()) {
    video.src = chosenSrc;
    safePlay();
  }

  let observer = null;
  if (MutationObserverCtor) {
    observer = new MutationObserverCtor(syncPlayback);
    observer.observe(welcome, {
      attributes: true,
      attributeFilter: ['data-scene-ready', 'hidden'],
    });
  }

  const disconnect = () => {
    clearPauseTimer();
    observer?.disconnect?.();
    video.removeEventListener?.('error', onError);
    if (typeof reducedMotionQuery?.removeEventListener === 'function') {
      reducedMotionQuery.removeEventListener('change', onReducedMotionChange);
    } else if (typeof reducedMotionQuery?.removeListener === 'function') {
      reducedMotionQuery.removeListener(onReducedMotionChange);
    }
  };

  if (reducedMotion) {
    return {active: false, reason: 'reduced-motion', disconnect};
  }

  return {
    active: true,
    src: chosenSrc,
    disconnect,
  };
}

if (typeof document !== 'undefined') {
  initHomeBackdropVideo();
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
