import { localizedText } from './i18n.mjs';

const MIB = 1024 * 1024;

export const G4_TILT_SHIFT_MODES = Object.freeze(['photo-only', 'always', 'off']);

export const G4_TILT_SHIFT_MODE_LABELS = Object.freeze({
  'photo-only': localizedText({ zh: '仅摄影', en: 'Photo only' }),
  always: localizedText({ zh: '始终', en: 'Always' }),
  off: localizedText({ zh: '关闭', en: 'Off' }),
});

export const G4_ART_PROFILES = Object.freeze([
  'route-b-2024',
  'next-gen4-preview',
  'legacy-gen1',
]);

export const G4_ART_PROFILE_LABELS = Object.freeze({
  'route-b-2024': 'Route B 2024',
  'next-gen4-preview': 'Next-Gen4 Preview',
  'legacy-gen1': 'Legacy Gen1',
});

export const G4_QUALITY_TIERS = Object.freeze([
  'ultra',
  'high',
  'medium',
  'low',
]);

export const G4_QUALITY_TIER_LABELS = Object.freeze({
  ultra: 'Ultra',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
});

export const G4_TOGGLE_SPECS = Object.freeze([
  Object.freeze({ key: 'g4aSimplifiedGI', label: 'G4-a 简化 GI', defaultEnabled: true }),
  Object.freeze({ key: 'g4bVolumetricAtmosphere', label: 'G4-b 体积大气', defaultEnabled: true }),
  Object.freeze({ key: 'g4cTaa', label: 'G4-c TAA', defaultEnabled: true }),
  Object.freeze({ key: 'tiltShiftDof', label: '移轴微缩景深', defaultEnabled: true }),
  Object.freeze({ key: 'volumetricCloudShadows', label: '体积云影', defaultEnabled: true }),
  Object.freeze({ key: 'xiangjiangMicroDetail', label: '湘江微细节', defaultEnabled: true }),
]);

export const G4_TILT_SHIFT_BOUNDS = Object.freeze({
  focusDistanceMeters: Object.freeze({
    key: 'focusDistanceMeters',
    label: '对焦距离 (m)',
    min: 5,
    max: 500,
    step: 1,
    defaultValue: 85,
    decimals: 0,
    unit: 'm',
  }),
  apertureFStop: Object.freeze({
    key: 'apertureFStop',
    label: '等效光圈 (f/)',
    min: 1.2,
    max: 16,
    step: 0.1,
    defaultValue: 4.0,
    decimals: 1,
    unit: '',
  }),
  tiltShiftBlurPx: Object.freeze({
    key: 'tiltShiftBlurPx',
    label: '移轴弥散 (px)',
    min: 0,
    max: 12,
    step: 0.1,
    defaultValue: 2.2,
    decimals: 1,
    unit: 'px',
  }),
  sharpenStrength: Object.freeze({
    key: 'sharpenStrength',
    label: localizedText({ zh: '锐化', en: 'Sharpen' }),
    min: 0,
    max: 1,
    step: 0.01,
    defaultValue: 0,
    decimals: 2,
    unit: '',
  }),
});

export function clampTiltShiftMode(value) {
  return G4_TILT_SHIFT_MODES.includes(value) ? value : G4_TILT_SHIFT_MODES[0];
}

export function clampTiltShiftParam(key, value) {
  const spec = G4_TILT_SHIFT_BOUNDS[key];
  if (!spec) {
    throw new RangeError(`Unknown tilt-shift parameter: ${String(key)}`);
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) {
    return spec.defaultValue;
  }
  const clamped = Math.min(spec.max, Math.max(spec.min, numeric));
  const factor = 10 ** spec.decimals;
  return Math.round(clamped * factor) / factor;
}

export function clampTiltShift(values = {}) {
  return {
    focusDistanceMeters: clampTiltShiftParam(
      'focusDistanceMeters',
      values.focusDistanceMeters ?? G4_TILT_SHIFT_BOUNDS.focusDistanceMeters.defaultValue,
    ),
    apertureFStop: clampTiltShiftParam(
      'apertureFStop',
      values.apertureFStop ?? G4_TILT_SHIFT_BOUNDS.apertureFStop.defaultValue,
    ),
    tiltShiftBlurPx: clampTiltShiftParam(
      'tiltShiftBlurPx',
      values.tiltShiftBlurPx ?? G4_TILT_SHIFT_BOUNDS.tiltShiftBlurPx.defaultValue,
    ),
    sharpenStrength: clampTiltShiftParam(
      'sharpenStrength',
      values.sharpenStrength ?? G4_TILT_SHIFT_BOUNDS.sharpenStrength.defaultValue,
    ),
    tiltShiftMode: clampTiltShiftMode(values.tiltShiftMode ?? G4_TILT_SHIFT_MODES[0]),
  };
}

export function formatBytesAsMiB(bytes) {
  const numeric = Number(bytes);
  if (!Number.isFinite(numeric) || numeric < 0) {
    return '0.0 MiB';
  }
  return `${(numeric / MIB).toFixed(1)} MiB`;
}

function normalizeArtProfile(profileId) {
  return G4_ART_PROFILES.includes(profileId) ? profileId : 'next-gen4-preview';
}

function normalizeQualityTier(tier) {
  return G4_QUALITY_TIERS.includes(tier) ? tier : 'high';
}

function createInitialToggles(initial = {}) {
  const result = {};
  for (const spec of G4_TOGGLE_SPECS) {
    result[spec.key] = typeof initial[spec.key] === 'boolean'
      ? initial[spec.key]
      : spec.defaultEnabled;
  }
  return result;
}

function normalizeAllocatedBytes(raw) {
  if (typeof raw === 'number') {
    const totalBytes = Number.isFinite(raw) && raw >= 0 ? raw : 0;
    return { totalBytes, breakdown: {} };
  }
  if (raw && typeof raw === 'object') {
    const breakdown = {};
    let sum = 0;
    for (const [key, val] of Object.entries(raw)) {
      if (key === 'total' || key === 'totalBytes') continue;
      const numeric = Number(val);
      if (Number.isFinite(numeric) && numeric >= 0) {
        breakdown[key] = numeric;
        sum += numeric;
      }
    }
    const explicitTotal = Number(raw.total ?? raw.totalBytes);
    const totalBytes = Number.isFinite(explicitTotal) && explicitTotal >= 0
      ? explicitTotal
      : sum;
    return { totalBytes, breakdown };
  }
  return { totalBytes: 0, breakdown: {} };
}

function normalizeTelemetry(stats = {}, previous = null) {
  const prev = previous ?? {
    gpuFrameMs: 0,
    drawCalls: 0,
    allocatedBytes: 0,
    allocatedBreakdown: {},
    pointLightCount: 0,
  };

  const rawGpuMs = stats.gpuFrameMs ?? stats.frameTimeMs;
  const gpuFrameMs = rawGpuMs !== undefined && Number.isFinite(Number(rawGpuMs)) && Number(rawGpuMs) >= 0
    ? Number(rawGpuMs)
    : prev.gpuFrameMs;

  const rawDrawCalls = stats.drawCalls;
  const drawCalls = rawDrawCalls !== undefined && Number.isFinite(Number(rawDrawCalls)) && Number(rawDrawCalls) >= 0
    ? Math.round(Number(rawDrawCalls))
    : prev.drawCalls;

  let allocatedBytes = prev.allocatedBytes;
  let allocatedBreakdown = { ...prev.allocatedBreakdown };
  if (stats.allocatedBytes !== undefined) {
    const normalized = normalizeAllocatedBytes(stats.allocatedBytes);
    allocatedBytes = normalized.totalBytes;
    allocatedBreakdown = normalized.breakdown;
  }

  const rawPointLights = stats.pointLightCount;
  const pointLightCount = rawPointLights !== undefined && Number.isFinite(Number(rawPointLights)) && Number(rawPointLights) >= 0
    ? Math.round(Number(rawPointLights))
    : prev.pointLightCount;

  return {
    gpuFrameMs,
    drawCalls,
    allocatedBytes,
    allocatedBreakdown,
    pointLightCount,
  };
}

function applyStyles(element, styles) {
  if (!element?.style) return;
  for (const [prop, val] of Object.entries(styles)) {
    element.style[prop] = val;
  }
}

/**
 * G4 实时摄影与画质调校后台面板（默认隐藏、退居后台可选工具，零侵入主玩法界面）。
 * 在无 DOM（Node 测试）环境下安全降级无报错。
 */
export function createG4CinemaHud(options = {}) {
  const {
    hotkey = 'F8',
    initialArtProfile = 'next-gen4-preview',
    initialQualityTier = 'high',
    initialToggles = {},
    initialTiltShift = {},
    initialTelemetry = {},
    onArtProfileChange = null,
    onQualityTierChange = null,
    onToggleChange = null,
    onTiltShiftChange = null,
    onVisibilityChange = null,
    onChange = null,
    document: customDocument = null,
    keyTarget: customKeyTarget = null,
  } = options;

  let disposed = false;
  let visible = false;
  let artProfile = normalizeArtProfile(initialArtProfile);
  let qualityTier = normalizeQualityTier(initialQualityTier);
  const toggles = createInitialToggles(initialToggles);
  let tiltShift = clampTiltShift(initialTiltShift);
  let telemetry = normalizeTelemetry(initialTelemetry);

  let mountedContainer = null;
  let rootEl = null;
  let attachedKeyTarget = null;
  let domRefs = null;
  const domCleanups = [];

  function snapshotState() {
    return {
      visible,
      artProfile,
      qualityTier,
      toggles: { ...toggles },
      tiltShift: { ...tiltShift },
      telemetry: {
        gpuFrameMs: telemetry.gpuFrameMs,
        drawCalls: telemetry.drawCalls,
        allocatedBytes: telemetry.allocatedBytes,
        allocatedBreakdown: { ...telemetry.allocatedBreakdown },
        pointLightCount: telemetry.pointLightCount,
      },
    };
  }

  function resolveDocument() {
    if (customDocument) return customDocument;
    return typeof globalThis.document !== 'undefined' ? globalThis.document : null;
  }

  function resolveKeyTarget(doc) {
    if (customKeyTarget) return customKeyTarget;
    if (typeof globalThis.window !== 'undefined' && typeof globalThis.window.addEventListener === 'function') {
      return globalThis.window;
    }
    if (doc && typeof doc.addEventListener === 'function') {
      return doc;
    }
    return null;
  }

  function syncDomVisibility() {
    if (!rootEl) return;
    rootEl.hidden = !visible;
    if (rootEl.style) {
      rootEl.style.display = visible ? 'block' : 'none';
      rootEl.style.pointerEvents = visible ? 'auto' : 'none';
    }
    rootEl.setAttribute?.('aria-hidden', visible ? 'false' : 'true');
  }

  function syncDomControls() {
    if (!domRefs) return;

    for (const [id, btn] of Object.entries(domRefs.profileButtons)) {
      const active = id === artProfile;
      btn.setAttribute?.('aria-pressed', active ? 'true' : 'false');
      applyStyles(btn, {
        background: active ? 'rgba(96, 165, 250, 0.28)' : 'rgba(255, 255, 255, 0.06)',
        borderColor: active ? 'rgba(147, 197, 253, 0.65)' : 'rgba(255, 255, 255, 0.1)',
        color: active ? '#f8fafc' : '#cbd5e1',
      });
    }

    for (const [tier, btn] of Object.entries(domRefs.tierButtons)) {
      const active = tier === qualityTier;
      btn.setAttribute?.('aria-pressed', active ? 'true' : 'false');
      applyStyles(btn, {
        background: active ? 'rgba(52, 211, 153, 0.24)' : 'rgba(255, 255, 255, 0.06)',
        borderColor: active ? 'rgba(110, 231, 183, 0.65)' : 'rgba(255, 255, 255, 0.1)',
        color: active ? '#f8fafc' : '#cbd5e1',
      });
    }

    for (const spec of G4_TOGGLE_SPECS) {
      const input = domRefs.toggleInputs[spec.key];
      if (input) {
        input.checked = Boolean(toggles[spec.key]);
      }
    }

    for (const [key, spec] of Object.entries(G4_TILT_SHIFT_BOUNDS)) {
      const sliderRef = domRefs.sliders[key];
      if (!sliderRef) continue;
      const val = tiltShift[key];
      sliderRef.input.value = String(val);
      sliderRef.valueEl.textContent = `${val.toFixed(spec.decimals)}${spec.unit ? ` ${spec.unit}` : ''}`;
    }

    for (const [mode, btn] of Object.entries(domRefs.modeButtons ?? {})) {
      const active = mode === tiltShift.tiltShiftMode;
      btn.setAttribute?.('aria-pressed', active ? 'true' : 'false');
      applyStyles(btn, {
        background: active ? 'rgba(96, 165, 250, 0.28)' : 'rgba(255, 255, 255, 0.06)',
        borderColor: active ? 'rgba(147, 197, 253, 0.65)' : 'rgba(255, 255, 255, 0.1)',
        color: active ? '#f8fafc' : '#cbd5e1',
      });
    }
  }

  function syncDomTelemetry() {
    if (!domRefs) return;
    domRefs.gpuFrameEl.textContent = `${telemetry.gpuFrameMs.toFixed(2)} ms`;
    domRefs.drawCallsEl.textContent = String(telemetry.drawCalls);

    const breakdownEntries = Object.entries(telemetry.allocatedBreakdown);
    if (breakdownEntries.length > 0) {
      const parts = breakdownEntries
        .map(([k, v]) => `${k}:${formatBytesAsMiB(v)}`)
        .join(' | ');
      domRefs.vramEl.textContent = `${formatBytesAsMiB(telemetry.allocatedBytes)} (${parts})`;
    } else {
      domRefs.vramEl.textContent = formatBytesAsMiB(telemetry.allocatedBytes);
    }

    domRefs.pointLightEl.textContent = `PointLight: ${telemetry.pointLightCount}`;
  }

  function emitChange(change) {
    if (typeof onChange === 'function') {
      onChange(snapshotState(), change);
    }
  }

  function show() {
    if (disposed) return false;
    if (!visible) {
      visible = true;
      syncDomVisibility();
      if (typeof onVisibilityChange === 'function') {
        onVisibilityChange(true, snapshotState());
      }
      emitChange({ type: 'visibility', visible: true });
    }
    return visible;
  }

  function hide() {
    if (disposed) return false;
    if (visible) {
      visible = false;
      syncDomVisibility();
      if (typeof onVisibilityChange === 'function') {
        onVisibilityChange(false, snapshotState());
      }
      emitChange({ type: 'visibility', visible: false });
    }
    return visible;
  }

  function toggle() {
    if (disposed) return false;
    return visible ? hide() : show();
  }

  function isVisible() {
    return visible;
  }

  function setArtProfile(profileId) {
    if (disposed) return artProfile;
    if (!G4_ART_PROFILES.includes(profileId)) {
      throw new RangeError(`Unknown art profile: ${String(profileId)}`);
    }
    if (artProfile !== profileId) {
      artProfile = profileId;
      syncDomControls();
      const state = snapshotState();
      if (typeof onArtProfileChange === 'function') {
        onArtProfileChange(artProfile, state);
      }
      emitChange({ type: 'artProfile', artProfile });
    }
    return artProfile;
  }

  function setQualityTier(tier) {
    if (disposed) return qualityTier;
    if (!G4_QUALITY_TIERS.includes(tier)) {
      throw new RangeError(`Unknown quality tier: ${String(tier)}`);
    }
    if (qualityTier !== tier) {
      qualityTier = tier;
      syncDomControls();
      const state = snapshotState();
      if (typeof onQualityTierChange === 'function') {
        onQualityTierChange(qualityTier, state);
      }
      emitChange({ type: 'qualityTier', qualityTier });
    }
    return qualityTier;
  }

  function setToggle(key, enabled) {
    if (disposed) return false;
    if (!Object.hasOwn(toggles, key)) {
      throw new RangeError(`Unknown G4 toggle: ${String(key)}`);
    }
    const next = Boolean(enabled);
    if (toggles[key] !== next) {
      toggles[key] = next;
      syncDomControls();
      const state = snapshotState();
      if (typeof onToggleChange === 'function') {
        onToggleChange(key, next, state);
      }
      emitChange({ type: 'toggle', key, enabled: next });
    }
    return toggles[key];
  }

  function setTiltShift(partial = {}) {
    if (disposed) return { ...tiltShift };
    const next = { ...tiltShift };
    let changed = false;
    for (const key of Object.keys(G4_TILT_SHIFT_BOUNDS)) {
      if (Object.hasOwn(partial, key) && partial[key] !== undefined) {
        const clamped = clampTiltShiftParam(key, partial[key]);
        if (clamped !== next[key]) {
          next[key] = clamped;
          changed = true;
        }
      }
    }
    if (Object.hasOwn(partial, 'tiltShiftMode') && partial.tiltShiftMode !== undefined) {
      const clampedMode = clampTiltShiftMode(partial.tiltShiftMode);
      if (clampedMode !== next.tiltShiftMode) {
        next.tiltShiftMode = clampedMode;
        changed = true;
      }
    }
    if (changed) {
      tiltShift = next;
      syncDomControls();
      const state = snapshotState();
      if (typeof onTiltShiftChange === 'function') {
        onTiltShiftChange({ ...tiltShift }, state);
      }
      emitChange({ type: 'tiltShift', tiltShift: { ...tiltShift } });
    }
    return { ...tiltShift };
  }

  function syncTelemetry(stats = {}) {
    if (disposed) return snapshotState().telemetry;
    telemetry = normalizeTelemetry(stats, telemetry);
    syncDomTelemetry();
    return snapshotState().telemetry;
  }

  function onKeyDown(event) {
    if (disposed || !event) return;
    if (event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === hotkey) {
      event.preventDefault?.();
      toggle();
    }
  }

  function bindListener(target, type, handler) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(type, handler);
    domCleanups.push(() => {
      target.removeEventListener?.(type, handler);
    });
  }

  function attachKeyListener(doc) {
    if (attachedKeyTarget) return;
    const keyTarget = resolveKeyTarget(doc);
    if (keyTarget && typeof keyTarget.addEventListener === 'function') {
      keyTarget.addEventListener('keydown', onKeyDown);
      attachedKeyTarget = keyTarget;
    }
  }

  function buildDomTree(doc) {
    const el = (tag, styles = {}, text = '') => {
      const node = doc.createElement(tag);
      applyStyles(node, styles);
      if (text) node.textContent = text;
      return node;
    };

    const root = el('aside', {
      position: 'fixed',
      top: '16px',
      right: '16px',
      zIndex: '9000',
      width: '324px',
      maxHeight: 'calc(100vh - 32px)',
      overflowY: 'auto',
      padding: '14px 16px',
      borderRadius: '12px',
      background: 'rgba(12, 16, 24, 0.78)',
      backdropFilter: 'blur(14px) saturate(135%)',
      WebkitBackdropFilter: 'blur(14px) saturate(135%)',
      border: '1px solid rgba(255, 255, 255, 0.12)',
      boxShadow: '0 14px 40px rgba(0, 0, 0, 0.45)',
      color: '#e8eef7',
      fontFamily: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      fontSize: '12px',
      lineHeight: '1.45',
      fontVariantNumeric: 'tabular-nums',
      boxSizing: 'border-box',
    });
    root.setAttribute?.('data-g4-cinema-hud', 'true');
    root.setAttribute?.('role', 'region');
    root.setAttribute?.('aria-label', 'G4 实时摄影与画质调校');

    // Header
    const header = el('div', {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: '12px',
      paddingBottom: '8px',
      borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
    });
    const titleWrap = el('div', { display: 'flex', flexDirection: 'column', gap: '2px' });
    titleWrap.appendChild(el('strong', { fontSize: '13px', fontWeight: '600', letterSpacing: '0.02em' }, 'G4 摄影与画质调校'));
    titleWrap.appendChild(el('span', { fontSize: '10px', color: '#94a3b8' }, `后台工具 · 按 ${hotkey} 显隐`));
    const closeBtn = el('button', {
      background: 'rgba(255, 255, 255, 0.08)',
      border: '1px solid rgba(255, 255, 255, 0.12)',
      borderRadius: '6px',
      color: '#cbd5e1',
      cursor: 'pointer',
      fontSize: '11px',
      padding: '2px 8px',
    }, '隐藏');
    closeBtn.type = 'button';
    bindListener(closeBtn, 'click', () => hide());
    header.appendChild(titleWrap);
    header.appendChild(closeBtn);
    root.appendChild(header);

    // Art Profiles
    const sectionLabelStyle = {
      fontSize: '10px',
      textTransform: 'uppercase',
      letterSpacing: '0.06em',
      color: '#94a3b8',
      marginBottom: '6px',
      marginTop: '10px',
    };
    const pillRowStyle = {
      display: 'flex',
      flexWrap: 'wrap',
      gap: '6px',
    };
    const pillBtnStyle = {
      flex: '1 1 auto',
      padding: '5px 8px',
      borderRadius: '7px',
      border: '1px solid rgba(255, 255, 255, 0.1)',
      background: 'rgba(255, 255, 255, 0.06)',
      color: '#cbd5e1',
      fontSize: '11px',
      cursor: 'pointer',
      textAlign: 'center',
    };

    root.appendChild(el('div', { ...sectionLabelStyle, marginTop: '0' }, '审美档案'));
    const profileRow = el('div', pillRowStyle);
    const profileButtons = {};
    for (const id of G4_ART_PROFILES) {
      const btn = el('button', pillBtnStyle, G4_ART_PROFILE_LABELS[id]);
      btn.type = 'button';
      btn.setAttribute?.('data-art-profile', id);
      bindListener(btn, 'click', () => setArtProfile(id));
      profileButtons[id] = btn;
      profileRow.appendChild(btn);
    }
    root.appendChild(profileRow);

    // Quality Tiers
    root.appendChild(el('div', sectionLabelStyle, '画质档位'));
    const tierRow = el('div', pillRowStyle);
    const tierButtons = {};
    for (const tier of G4_QUALITY_TIERS) {
      const btn = el('button', pillBtnStyle, G4_QUALITY_TIER_LABELS[tier]);
      btn.type = 'button';
      btn.setAttribute?.('data-quality-tier', tier);
      bindListener(btn, 'click', () => setQualityTier(tier));
      tierButtons[tier] = btn;
      tierRow.appendChild(btn);
    }
    root.appendChild(tierRow);

    // G4 Feature Toggles
    root.appendChild(el('div', sectionLabelStyle, 'G4 分项开关'));
    const toggleList = el('div', {
      display: 'grid',
      gridTemplateColumns: '1fr 1fr',
      gap: '6px',
    });
    const toggleInputs = {};
    for (const spec of G4_TOGGLE_SPECS) {
      const label = el('label', {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '6px',
        padding: '5px 8px',
        borderRadius: '7px',
        background: 'rgba(255, 255, 255, 0.04)',
        border: '1px solid rgba(255, 255, 255, 0.07)',
        cursor: 'pointer',
        fontSize: '11px',
      });
      const textSpan = el('span', {}, spec.label);
      const input = doc.createElement('input');
      input.type = 'checkbox';
      input.checked = Boolean(toggles[spec.key]);
      input.setAttribute?.('data-g4-toggle', spec.key);
      bindListener(input, 'change', () => setToggle(spec.key, input.checked));
      label.appendChild(textSpan);
      label.appendChild(input);
      toggleInputs[spec.key] = input;
      toggleList.appendChild(label);
    }
    root.appendChild(toggleList);

    // Tilt-Shift Sliders
    root.appendChild(el('div', sectionLabelStyle, '移轴焦段'));
    const sliderBox = el('div', { display: 'flex', flexDirection: 'column', gap: '8px' });
    const sliders = {};
    for (const [key, spec] of Object.entries(G4_TILT_SHIFT_BOUNDS)) {
      const row = el('div', { display: 'flex', flexDirection: 'column', gap: '3px' });
      const top = el('div', { display: 'flex', justifyContent: 'space-between', fontSize: '11px' });
      const labelEl = el('span', { color: '#cbd5e1' }, spec.label);
      const valueEl = el('span', {
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
        color: '#93c5fd',
      });
      top.appendChild(labelEl);
      top.appendChild(valueEl);

      const input = doc.createElement('input');
      input.type = 'range';
      input.min = String(spec.min);
      input.max = String(spec.max);
      input.step = String(spec.step);
      input.value = String(tiltShift[key]);
      input.setAttribute?.('data-tilt-shift', key);
      applyStyles(input, { width: '100%', cursor: 'pointer' });
      bindListener(input, 'input', () => setTiltShift({ [key]: Number(input.value) }));

      row.appendChild(top);
      row.appendChild(input);
      sliderBox.appendChild(row);
      sliders[key] = { input, valueEl };
    }
    root.appendChild(sliderBox);

    // Tilt-Shift Mode (photo-only / always / off)
    root.appendChild(el('div', sectionLabelStyle, localizedText({ zh: '移轴模式', en: 'Tilt-shift mode' })));
    const modeRow = el('div', pillRowStyle);
    const modeButtons = {};
    for (const mode of G4_TILT_SHIFT_MODES) {
      const btn = el('button', pillBtnStyle, G4_TILT_SHIFT_MODE_LABELS[mode]);
      btn.type = 'button';
      btn.setAttribute?.('data-tilt-shift-mode', mode);
      bindListener(btn, 'click', () => setTiltShift({ tiltShiftMode: mode }));
      modeButtons[mode] = btn;
      modeRow.appendChild(btn);
    }
    root.appendChild(modeRow);

    // Read-only Telemetry Bar
    root.appendChild(el('div', sectionLabelStyle, '实时遥测（只读）'));
    const telemetryBox = el('div', {
      display: 'grid',
      gridTemplateColumns: '1fr 1fr',
      gap: '6px',
      padding: '8px 10px',
      borderRadius: '8px',
      background: 'rgba(0, 0, 0, 0.32)',
      border: '1px solid rgba(255, 255, 255, 0.08)',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      fontSize: '11px',
    });

    const makeMetric = (name) => {
      const cell = el('div', { display: 'flex', flexDirection: 'column', gap: '1px' });
      cell.appendChild(el('span', { fontSize: '10px', color: '#64748b' }, name));
      const val = el('span', { color: '#e2e8f0' }, '—');
      cell.appendChild(val);
      telemetryBox.appendChild(cell);
      return val;
    };

    const gpuFrameEl = makeMetric('GPU 帧时');
    const drawCallsEl = makeMetric('DrawCalls');

    const vramCell = el('div', {
      gridColumn: '1 / -1',
      display: 'flex',
      flexDirection: 'column',
      gap: '1px',
    });
    vramCell.appendChild(el('span', { fontSize: '10px', color: '#64748b' }, '显存 allocatedBytes'));
    const vramEl = el('span', { color: '#e2e8f0', wordBreak: 'break-word' }, '0.0 MiB');
    vramCell.appendChild(vramEl);
    telemetryBox.appendChild(vramCell);

    const pointLightEl = el('div', {
      gridColumn: '1 / -1',
      color: '#6ee7b7',
      fontSize: '11px',
      paddingTop: '2px',
      borderTop: '1px solid rgba(255, 255, 255, 0.06)',
    }, 'PointLight: 0');
    telemetryBox.appendChild(pointLightEl);

    root.appendChild(telemetryBox);

    domRefs = {
      profileButtons,
      tierButtons,
      toggleInputs,
      sliders,
      modeButtons,
      gpuFrameEl,
      drawCallsEl,
      vramEl,
      pointLightEl,
    };

    return root;
  }

  function mount(container = null) {
    if (disposed) return null;
    const doc = resolveDocument();
    attachKeyListener(doc);

    if (!doc || typeof doc.createElement !== 'function') {
      return null;
    }

    const target = container ?? doc.body ?? null;
    if (!target || typeof target.appendChild !== 'function') {
      return null;
    }

    if (rootEl && mountedContainer === target) {
      syncDomControls();
      syncDomTelemetry();
      syncDomVisibility();
      return rootEl;
    }

    if (rootEl && mountedContainer && typeof mountedContainer.removeChild === 'function') {
      try {
        mountedContainer.removeChild(rootEl);
      } catch {
        // Ignore if already detached.
      }
    }

    while (domCleanups.length > 0) {
      const fn = domCleanups.pop();
      fn();
    }

    mountedContainer = target;
    rootEl = buildDomTree(doc);
    target.appendChild(rootEl);
    syncDomControls();
    syncDomTelemetry();
    syncDomVisibility();
    return rootEl;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    visible = false;

    if (attachedKeyTarget) {
      attachedKeyTarget.removeEventListener?.('keydown', onKeyDown);
      attachedKeyTarget = null;
    }

    while (domCleanups.length > 0) {
      const fn = domCleanups.pop();
      fn();
    }

    if (rootEl && mountedContainer && typeof mountedContainer.removeChild === 'function') {
      try {
        mountedContainer.removeChild(rootEl);
      } catch {
        // Ignore if already detached.
      }
    }

    rootEl = null;
    mountedContainer = null;
    domRefs = null;
  }

  return {
    mount,
    show,
    hide,
    toggle,
    isVisible,
    syncTelemetry,
    getState: snapshotState,
    setArtProfile,
    setQualityTier,
    setToggle,
    setTiltShift,
    dispose,
  };
}
