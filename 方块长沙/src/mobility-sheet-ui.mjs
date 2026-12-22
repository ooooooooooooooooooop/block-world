import { localizedText } from './i18n.mjs';
import { SHARED_MOBILITY_RATES, quoteSharedRideFee } from './economy-catalog.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';

const ACTIVE_TAXI_STATUSES = new Set(['dispatching', 'arriving', 'boarding', 'riding']);
const CANCELLABLE_TAXI_STATUSES = new Set(['dispatching', 'arriving', 'boarding']);
const SHARED_RIDE_METERS = new WeakMap();
const DOC_REFRESH_STATES = new WeakMap();

function getDocRefreshState(doc) {
  if (!doc || typeof doc !== 'object') return null;
  let state = DOC_REFRESH_STATES.get(doc);
  if (!state) {
    state = { seq: 0, lastExternalSeq: 0, inFlight: null, statusEl: null };
    DOC_REFRESH_STATES.set(doc, state);
  }
  return state;
}

function createRefreshStatusEl(doc) {
  const el = createEl(doc, 'p', 'v7-mobility-status v7-mobility-refresh-status');
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.setAttribute('aria-atomic', 'true');
  el.dataset.refreshStatus = 'true';
  applyRefreshFeedback(el, null, 0);
  return el;
}

function resetDocRefreshState(state) {
  if (!state) return;
  if (state.statusEl) {
    applyRefreshFeedback(state.statusEl, null, 0);
  }
  state.seq = 0;
  state.lastExternalSeq = 0;
  state.statusEl = null;
}

function tr(zh, en, tFn) {
  if (typeof tFn === 'function') {
    const out = tFn(zh);
    if (typeof out === 'string' && out !== zh) return out;
  }
  return localizedText({ zh, en });
}

function translateExisting(text, tFn) {
  if (text == null) return '';
  const str = String(text);
  return typeof tFn === 'function' ? tFn(str) : localizedText(str);
}

function defaultFormatCoins(amount) {
  return `${amount} ${localizedText({ zh: '长沙币', en: 'coins' })}`;
}

function createEl(doc, tag, className, text) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function createVehicleIcon(doc, kind) {
  const wrap = createEl(doc, 'span', 'v7-mobility-icon');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.dataset.vehicleKind = kind || 'none';
  if (typeof doc.createElementNS === 'function') {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '20');
    svg.setAttribute('height', '20');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    const path = doc.createElementNS(ns, 'path');
    if (kind === 'taxi' || kind === 'car' || kind === 'shared-car') {
      path.setAttribute('d', 'M5 14l1.5-4.5h11L19 14M4 14h16v4h-2v-1H6v1H4v-4zm3 1.5h.01M17 15.5h.01');
    } else if (kind === 'scooter' || kind === 'ebike' || kind === 'shared-ebike') {
      path.setAttribute('d', 'M6 17a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm12 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM9 14h4l2-6h2');
    } else {
      path.setAttribute('d', 'M6 17a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm12 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 14l4-5h4l4 5');
    }
    svg.appendChild(path);
    wrap.appendChild(svg);
  } else {
    wrap.textContent = kind === 'taxi' ? '🚕' : kind === 'scooter' ? '🛵' : '🚲';
  }
  return wrap;
}

/**
 * Formats an existing vehicle or taxi quote object without computing new prices.
 * @param {object|number|null|undefined} quote
 * @param {(text: string) => string} [t]
 * @returns {string}
 */
export function describeBilling(quote, t) {
  if (quote == null) return '';
  const unit = tr('长沙币', 'coins', t);
  if (typeof quote === 'number') {
    return Number.isFinite(quote) ? `${quote} ${unit}` : '';
  }
  if (typeof quote !== 'object') return '';
  if (typeof quote.ruleText === 'string' && quote.ruleText.trim()) {
    return translateExisting(quote.ruleText, t);
  }

  const parts = [];
  const baseFare = quote.startFare ?? quote.baseFare;
  if (Number.isFinite(baseFare)) {
    parts.push(`${tr('起步价', 'Base fare', t)} ${baseFare} ${unit}`);
  }
  const activeFare = quote.fareYuan ?? quote.meterFare ?? quote.amount ?? quote.fare;
  if (Number.isFinite(activeFare) && activeFare !== baseFare) {
    parts.push(`${tr('车费', 'Fare', t)} ${activeFare} ${unit}`);
  }
  if (Number.isFinite(quote.hourlyRate)) {
    parts.push(`${quote.hourlyRate} ${unit}/${tr('小时', 'hr', t)}`);
  }
  if (Number.isFinite(quote.singleRentalPrice)) {
    parts.push(`${tr('单次', 'Single', t)} ${quote.singleRentalPrice} ${unit}`);
  }
  if (Number.isFinite(quote.dayRentalPrice)) {
    parts.push(`${tr('日租', 'Day', t)} ${quote.dayRentalPrice} ${unit}`);
  }
  if (Number.isFinite(quote.baseKm)) {
    parts.push(`${tr('含', 'Incl.', t)} ${quote.baseKm} km`);
  }
  if (Number.isFinite(quote.perKm)) {
    parts.push(`${tr('超出', 'Extra', t)} ${quote.perKm} ${unit}/km`);
  }
  if (Number.isFinite(quote.distanceKm)) {
    parts.push(`${quote.distanceKm.toFixed(2)} km`);
  } else if (Number.isFinite(quote.distanceMeters)) {
    parts.push(`${Math.round(quote.distanceMeters)} m`);
  }

  if (parts.length > 0) return parts.join(' · ');
  if (typeof quote.summary === 'string' && quote.summary.trim()) {
    return translateExisting(quote.summary, t);
  }
  return tr('按实际计费规则结算', 'Billed at standard rate', t);
}

function resolveSharedRateKind(candidate) {
  if (!candidate || candidate.shared === false) return null;
  const direct = candidate.sharedKind ?? candidate.rateKind ?? candidate.vehicleKind;
  if (typeof direct === 'string' && Object.hasOwn(SHARED_MOBILITY_RATES, direct)) {
    return direct;
  }
  const kind = candidate.vehicleKind;
  if (kind === 'bike' || kind === 'bicycle') return 'shared-bike';
  if (kind === 'scooter' || kind === 'ebike') return 'shared-ebike';
  if (kind === 'car') return 'shared-car';
  return null;
}

function formatElapsedDuration(durationMs) {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = n => String(n).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
}

function computeSharedRideMeterData(sharedRide, nowMs) {
  if (!sharedRide || typeof sharedRide.kind !== 'string' || !Object.hasOwn(SHARED_MOBILITY_RATES, sharedRide.kind)) {
    return null;
  }
  const startedAt = Number(sharedRide.startedAt);
  const effectiveNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  if (!Number.isFinite(startedAt) || !Number.isFinite(effectiveNow)) return null;
  const durationMs = Math.max(0, Math.trunc(effectiveNow - startedAt));
  const distanceKm = Number.isFinite(sharedRide.distanceKm) && sharedRide.distanceKm >= 0
    ? sharedRide.distanceKm
    : 0;
  const fee = quoteSharedRideFee(sharedRide.kind, durationMs, distanceKm);
  if (fee === null) return null;
  return { durationMs, fee, distanceKm };
}

function applyMeterText(durationEl, feeEl, meter, { t, formatCoins }) {
  durationEl.textContent = `${tr('已用时长', 'Elapsed', t)} ${formatElapsedDuration(meter.durationMs)}`;
  feeEl.textContent = `${tr('预计费用', 'Est. fare', t)} ${formatCoins(meter.fee)}`;
}

function describeSharedRateRule(kind, { t, formatCoins = defaultFormatCoins } = {}) {
  if (typeof kind !== 'string' || !Object.hasOwn(SHARED_MOBILITY_RATES, kind)) return '';
  const rate = SHARED_MOBILITY_RATES[kind];
  const intervalMin = Math.round(rate.intervalMs / 60_000);
  const startFare = quoteSharedRideFee(kind, 1);
  if (startFare === null) return '';

  const parts = [];
  if (rate.minimumFee > 0) {
    parts.push(`${tr('最低', 'Min', t)} ${formatCoins(startFare)}`);
    parts.push(`${tr('每', 'Every', t)} ${intervalMin} ${tr('分钟', 'min', t)} ${formatCoins(rate.intervalFee)}`);
  } else {
    parts.push(`${tr('起步', 'Start', t)} ${formatCoins(startFare)} (${tr('含', 'incl.', t)} ${intervalMin} ${tr('分钟', 'min', t)})`);
    parts.push(`${tr('续费', 'Then', t)} ${formatCoins(rate.intervalFee)}/${intervalMin}${tr('分钟', ' min', t)}`);
  }
  if (rate.perKm > 0) {
    parts.push(`${tr('里程费', 'Mileage', t)} ${formatCoins(rate.perKm)}/km`);
  }
  return parts.join(' · ');
}

/**
 * Updates elapsed duration and estimated fare in-place without rebuilding the sheet.
 */
export function updateSharedRideMeter(sheet, { sharedRide = null, nowMs } = {}) {
  if (!sheet || !sharedRide || sharedRide.rideId == null) return false;
  const binding = SHARED_RIDE_METERS.get(sheet);
  if (!binding) return false;
  const incomingId = String(sharedRide.rideId);
  if (!binding.rideId || binding.rideId !== incomingId) return false;
  const meter = computeSharedRideMeterData(sharedRide, nowMs);
  if (!meter) return false;
  applyMeterText(binding.durationEl, binding.feeEl, meter, {
    t: binding.t,
    formatCoins: binding.formatCoins,
  });
  return true;
}

export function formatNearestDockText(nearest, t) {
  if (!nearest || !Number.isFinite(nearest.distance)) return '';
  const isCatalog = nearest.source === 'catalog';
  const rawName = nearest.label ?? nearest.name ?? '';
  const label = rawName ? `${translateExisting(rawName, t)} ` : '';
  const compass = typeof nearest.direction === 'string' ? nearest.direction.trim() : '';
  const relative = typeof nearest.relativeDirection === 'string' ? nearest.relativeDirection.trim() : '';
  const parts = [
    compass ? translateExisting(compass, t) : '',
    relative ? translateExisting(relative, t) : '',
    tr(`约 ${Math.round(nearest.distance)} 米`, `~${Math.round(nearest.distance)} m`, t),
  ].filter(Boolean);
  const guidance = parts.join(' · ');
  return isCatalog
    ? tr(
        `最近停放点：${label}${guidance} · 走近至 3 米内可扫码骑行`,
        `Nearest dock: ${label}${guidance} · Walk within 3 m to scan and ride.`,
        t
      )
    : tr(
        `最近可用车：${label}${guidance}`,
        `Nearest vehicle: ${label}${guidance}`,
        t
      );
}

function classifyRefreshSnapshot({
  isUnloaded,
  hasVehicle,
  isInsufficientBalance,
  hasNearest,
  isCatalogNearest,
  candidate,
  nearest,
}) {
  if (isUnloaded) {
    return { kind: 'unloaded', distance: null, source: null, isInsufficientBalance: false };
  }
  if (hasVehicle) {
    const distance = Number.isFinite(candidate?.distance) ? Math.round(candidate.distance) : null;
    return { kind: 'ready', distance, source: 'active', isInsufficientBalance: Boolean(isInsufficientBalance) };
  }
  if (isCatalogNearest) {
    return { kind: 'catalog', distance: Math.round(nearest.distance), source: 'catalog', isInsufficientBalance: false };
  }
  if (hasNearest) {
    return { kind: 'active-far', distance: Math.round(nearest.distance), source: nearest.source || 'active', isInsufficientBalance: false };
  }
  return { kind: 'empty', distance: null, source: null, isInsufficientBalance: false };
}

function formatRefreshFeedback(snapshot, { seq = 1, sameOutcome = false, balance = null, t, formatCoins = defaultFormatCoins } = {}) {
  const prefix = seq > 1
    ? tr(`已刷新（第 ${seq} 次）`, `Refreshed (#${seq})`, t)
    : tr('已刷新', 'Refreshed', t);
  const zeroBalanceNote = (!snapshot || snapshot.kind !== 'ready') && balance === 0
    ? tr(` · 当前余额 ${formatCoins(0)}`, ` · Balance ${formatCoins(0)}`, t)
    : '';

  if (!snapshot || snapshot.kind === 'error') {
    return {
      kind: 'error',
      text: tr('刷新失败，未能读取附近车辆状态，请稍后重试', 'Refresh failed. Could not read nearby vehicle status. Try again.', t),
    };
  }
  if (snapshot.kind === 'unloaded') {
    return {
      kind: 'unloaded',
      text: `${prefix} · ${tr('附近街区信息正在准备中，暂未获取到附近车辆', 'Nearby street info is getting ready; no vehicles available yet.', t)}${zeroBalanceNote}`,
    };
  }
  if (snapshot.kind === 'ready') {
    if (snapshot.isInsufficientBalance) {
      return {
        kind: 'ready',
        text: `${prefix} · ${tr('附近车辆已在可扫码范围内，但当前余额不足以支付起步费', 'Vehicle is within scan range, but balance is below the start fare.', t)}`,
      };
    }
    const distPart = Number.isFinite(snapshot.distance)
      ? tr(`（约 ${snapshot.distance} 米）`, ` (~${snapshot.distance} m)`, t)
      : '';
    return {
      kind: 'ready',
      text: `${prefix} · ${tr(`车辆已在可扫码范围内${distPart}，可直接扫码骑行`, `Vehicle is within scan range${distPart}. Ready to scan.`, t)}`,
    };
  }
  if (snapshot.kind === 'catalog') {
    const dist = snapshot.distance;
    const detail = sameOutcome
      ? tr(`最近停放点仍在 ${dist} 米外，走近至 3 米内可查看实车并扫码`, `Nearest dock is still ${dist} m away; walk within 3 m to check bikes and scan.`, t)
      : tr(`最近停放点在 ${dist} 米外，走近至 3 米内可查看实车并扫码`, `Nearest dock is ${dist} m away; walk within 3 m to check bikes and scan.`, t);
    return {
      kind: 'catalog',
      text: `${prefix} · ${detail}${zeroBalanceNote}`,
    };
  }
  if (snapshot.kind === 'active-far') {
    const dist = snapshot.distance;
    const detail = sameOutcome
      ? tr(`最近停放车辆仍在 ${dist} 米外，走近至 3 米内可扫码`, `Nearest parked vehicle is still ${dist} m away; walk within 3 m to scan.`, t)
      : tr(`最近停放车辆在 ${dist} 米外，走近至 3 米内可扫码`, `Nearest parked vehicle is ${dist} m away; walk within 3 m to scan.`, t);
    return {
      kind: 'active-far',
      text: `${prefix} · ${detail}${zeroBalanceNote}`,
    };
  }
  return {
    kind: 'empty',
    text: `${prefix} · ${tr('附近暂未发现停放点或可用车辆', 'No nearby docks or available vehicles found.', t)}${zeroBalanceNote}`,
  };
}

function applyRefreshFeedback(statusEl, feedback, seq) {
  if (!statusEl) return;
  if (!feedback || !feedback.text) {
    statusEl.dataset.refreshState = 'idle';
    statusEl.dataset.refreshSeq = '0';
    delete statusEl.dataset.refreshKind;
    statusEl.textContent = '';
    return;
  }
  statusEl.dataset.refreshState = 'reported';
  statusEl.dataset.refreshKind = feedback.kind;
  statusEl.dataset.refreshSeq = String(seq);
  statusEl.textContent = feedback.text;
}

function restoreRefreshFocus(doc, target, hadFocus, previousButton) {
  if (!target || typeof target.focus !== 'function') return;
  const active = doc?.activeElement;
  if (hadFocus || !active || active === previousButton || active === doc?.body) {
    target.focus({ preventScroll: true });
  }
}

/**
 * Builds the shared-ride & dealership pickup sheet element using pure DOM APIs.
 */
export function buildSharedRideSheet(doc, {
  candidate = null,
  nearShop = false,
  selected,
  mobility = null,
  sharedRide = null,
  nowMs,
  busy = false,
  loaded = true,
  status = null,
  balance = null,
  requiredFare = null,
  refreshSeq = 0,
  refreshError = null,
  trackingNearest = false,
  t,
  formatCoins = defaultFormatCoins,
  onRide,
  onDealerPickup,
  onPark,
  onRefresh,
  onTrackNearest,
} = {}) {
  const docRefreshState = getDocRefreshState(doc);
  const isRiding = Boolean(
    mobility && ((typeof mobility.mode === 'string' && mobility.mode !== 'walk') || mobility.riding === true)
  );
  if (isRiding) {
    if (docRefreshState && !docRefreshState.inFlight) {
      resetDocRefreshState(docRefreshState);
    }
    const hasSharedRide = Boolean(
      sharedRide &&
      typeof sharedRide.kind === 'string' &&
      Object.hasOwn(SHARED_MOBILITY_RATES, sharedRide.kind)
    );
    const card = createEl(doc, 'section', 'v7-mobility-card v7-mobility-shared');
    card.dataset.sheet = 'shared-ride';
    card.dataset.mode = hasSharedRide ? 'riding-shared' : 'riding-owned';
    card.dataset.ownership = hasSharedRide ? 'rented' : 'owned';
    if (hasSharedRide && sharedRide.rideId != null) {
      card.dataset.rideId = String(sharedRide.rideId);
    }

    const activeKind = hasSharedRide ? sharedRide.kind : (mobility.vehicleKind || 'bike');
    const head = createEl(doc, 'header', 'v7-mobility-head');
    const icon = createVehicleIcon(doc, activeKind);
    const titleText = hasSharedRide
      ? translateExisting(sharedRide.label ?? sharedRide.name ?? SHARED_MOBILITY_RATES[sharedRide.kind]?.name ?? '共享车辆', t)
      : translateExisting(mobility.label ?? mobility.name ?? vehicleSpec(mobility.vehicleKind)?.name ?? '自有车辆', t);
    const title = createEl(doc, 'h3', 'v7-mobility-title', titleText);
    const statusPill = createEl(
      doc,
      'span',
      'v7-mobility-pill',
      hasSharedRide ? tr('租用中', 'Rented', t) : tr('已拥有 · 骑行中', 'Owned · Riding', t)
    );
    statusPill.dataset.status = 'riding';
    head.append(icon, title, statusPill);
    card.append(head);

    const meta = createEl(doc, 'div', 'v7-mobility-meta');
    if (hasSharedRide) {
      const meter = computeSharedRideMeterData(sharedRide, nowMs);
      const meterEl = createEl(doc, 'p', 'v7-mobility-stats v7-mobility-num');
      meterEl.dataset.sharedRideMeter = 'true';
      const durationEl = createEl(doc, 'span', 'v7-mobility-duration');
      durationEl.dataset.rideDuration = 'true';
      const sepEl = createEl(doc, 'span', '', ' · ');
      const feeEl = createEl(doc, 'span', 'v7-mobility-fee');
      feeEl.dataset.rideFee = 'true';
      if (meter) {
        applyMeterText(durationEl, feeEl, meter, { t, formatCoins });
      }
      meterEl.append(durationEl, sepEl, feeEl);
      meta.append(meterEl);

      const rateRule = describeSharedRateRule(sharedRide.kind, { t, formatCoins });
      if (rateRule) {
        meta.append(createEl(doc, 'p', 'v7-mobility-billing v7-mobility-num', rateRule));
      }

      if (sharedRide.rideId != null) {
        SHARED_RIDE_METERS.set(card, {
          rideId: String(sharedRide.rideId),
          durationEl,
          feeEl,
          t,
          formatCoins,
        });
      }
    } else {
      meta.append(createEl(
        doc,
        'p',
        'v7-mobility-billing v7-mobility-num',
        tr('自有车辆 · 免费骑行', 'Owned · Free ride', t)
      ));
    }
    card.append(meta);

    const actions = createEl(doc, 'div', 'v7-mobility-actions');
    const parkLabel = hasSharedRide
      ? (busy ? tr('正在还车…', 'Returning…', t) : tr('停车还车', 'Park & Return', t))
      : (busy ? tr('正在停车…', 'Parking…', t) : tr('停车', 'Park', t));
    const parkBtn = createEl(doc, 'button', 'v7-mobility-primary', parkLabel);
    parkBtn.type = 'button';
    parkBtn.dataset.mobilityAction = 'park';
    parkBtn.disabled = Boolean(busy);
    if (busy) {
      parkBtn.setAttribute('aria-busy', 'true');
    }
    if (typeof onPark === 'function') {
      parkBtn.onclick = () => {
        if (busy) return;
        onPark();
      };
    }
    actions.append(parkBtn);
    card.append(actions);
    return card;
  }

  const isResourceUnready = loaded === false || status === 'unloaded' || status === 'loading' || candidate?.unloaded === true;
  const isBeyondScanLimit = Boolean(
    candidate?.vehicleKind &&
    candidate?.shared !== false &&
    Number.isFinite(candidate?.distance) &&
    candidate.distance > 3
  );
  const hasVehicle = !isResourceUnready && Boolean(candidate?.vehicleKind) && !isBeyondScanLimit;
  const nearest = candidate?.nearestVehicle ?? (isBeyondScanLimit ? candidate : null);
  const hasNearest = Boolean(!hasVehicle && nearest && Number.isFinite(nearest.distance));
  const isCatalogNearest = hasNearest && nearest.source === 'catalog';
  const isUnloaded = !hasVehicle && isResourceUnready;
  const sharedRateKind = hasVehicle ? resolveSharedRateKind(candidate) : null;
  const minStartFare = Number.isFinite(requiredFare)
    ? requiredFare
    : (sharedRateKind ? quoteSharedRideFee(sharedRateKind, 1) : null);
  const isInsufficientBalance = Boolean(
    hasVehicle &&
    candidate?.shared !== false &&
    (candidate?.insufficientBalance === true ||
      status === 'insufficient-balance' ||
      (Number.isFinite(balance) && Number.isFinite(minStartFare) && balance < minStartFare))
  );

  const card = createEl(doc, 'section', 'v7-mobility-card v7-mobility-shared');
  card.dataset.sheet = 'shared-ride';
  if (isCatalogNearest) {
    card.dataset.dockSource = 'catalog';
  }
  if (typeof selected === 'string' && selected) {
    card.dataset.selectedVehicle = selected;
  }
  if (hasVehicle) {
    card.dataset.ownership = candidate?.shared === false ? 'owned' : 'shared';
  }
  card.dataset.mode = isUnloaded
    ? 'unloaded'
    : isInsufficientBalance
      ? 'insufficient-balance'
      : hasVehicle
        ? 'ready'
        : hasNearest
          ? 'out-of-range'
          : 'empty';

  const head = createEl(doc, 'header', 'v7-mobility-head');
  const icon = createVehicleIcon(doc, hasVehicle ? candidate.vehicleKind : (hasNearest ? (nearest.vehicleKind || 'none') : 'none'));
  const titleText = isUnloaded
    ? tr('附近街区加载中', 'Loading nearby area', t)
    : hasVehicle
      ? translateExisting(candidate.label ?? candidate.name ?? '停放的车辆', t)
      : isCatalogNearest
        ? tr('附近有停放点', 'Dock nearby', t)
        : hasNearest
          ? tr('附近有车（超出 3 米扫码范围）', 'Vehicle nearby (beyond 3 m scan range)', t)
          : tr('附近暂无可用车辆', 'No nearby vehicle', t);
  const title = createEl(doc, 'h3', 'v7-mobility-title', titleText);
  const statusPill = createEl(
    doc,
    'span',
    'v7-mobility-pill',
    isUnloaded
      ? tr('加载中', 'Loading', t)
      : isInsufficientBalance
        ? tr('余额不足', 'Low balance', t)
        : hasVehicle
          ? (candidate?.shared === false ? tr('已拥有', 'Owned', t) : tr('可扫码', 'Ready', t))
          : isCatalogNearest
            ? tr('需走近', 'Walk closer', t)
            : hasNearest
              ? tr('超距', 'Too far', t)
              : tr('无车', 'Empty', t)
  );
  statusPill.dataset.status = isUnloaded
    ? 'loading'
    : isInsufficientBalance
      ? 'insufficient-balance'
      : hasVehicle
        ? 'ready'
        : hasNearest
          ? 'out-of-range'
          : 'empty';
  head.append(icon, title, statusPill);
  card.append(head);

  const meta = createEl(doc, 'div', 'v7-mobility-meta');
  if (isUnloaded) {
    meta.append(createEl(
      doc,
      'p',
      'v7-mobility-hint',
      tr(
        '附近街区与车辆信息正在准备中，请稍候或点击刷新重试。',
        'Nearby street and vehicle info are getting ready. Wait a moment or tap refresh.',
        t
      )
    ));
  } else if (hasVehicle) {
    const details = [];
    const battery = candidate.batteryPercent ?? candidate.battery;
    if (Number.isFinite(battery)) {
      details.push(`${tr('电量', 'Battery', t)} ${Math.round(battery)}%`);
    }
    if (Number.isFinite(candidate.distance)) {
      details.push(`${tr('距离', 'Dist', t)} ${Math.round(candidate.distance)} m`);
    }
    if (details.length > 0) {
      meta.append(createEl(doc, 'p', 'v7-mobility-stats v7-mobility-num', details.join(' · ')));
    }
    const billingSource = candidate.quote ?? candidate.billing;
    const billingText = candidate.shared === false
      ? tr('自有车辆 · 免费骑行', 'Owned · Free ride', t)
      : sharedRateKind
        ? describeSharedRateRule(sharedRateKind, { t, formatCoins })
        : billingSource
          ? describeBilling(billingSource, t)
          : Number.isFinite(candidate.hourlyRate)
            ? `${formatCoins(candidate.hourlyRate)}/${tr('小时', 'hr', t)}`
            : tr('按实际计费规则结算', 'Billed at standard rate', t);
    meta.append(createEl(doc, 'p', 'v7-mobility-billing v7-mobility-num', billingText));
    if (isInsufficientBalance) {
      const hintText = Number.isFinite(balance) && Number.isFinite(minStartFare)
        ? tr(
            `当前余额 ${formatCoins(balance)}，起步需 ${formatCoins(minStartFare)}，请先挣钱再扫码。`,
            `Balance ${formatCoins(balance)} is below the ${formatCoins(minStartFare)} start fare.`,
            t
          )
        : tr(
            '当前余额不足以支付起步费用，可先去附近完成一单配送或打工。',
            'Insufficient balance for the start fare. Earn coins nearby first.',
            t
          );
      meta.append(createEl(doc, 'p', 'v7-mobility-hint v7-mobility-num', hintText));
    }
  } else if (hasNearest) {
    const directionEl = createEl(
      doc,
      'p',
      'v7-mobility-hint v7-mobility-num',
      formatNearestDockText(nearest, t)
    );
    directionEl.setAttribute('data-shared-ride-direction', '');
    meta.append(directionEl);
    const nearestRateKind = resolveSharedRateKind(nearest);
    const nearestBillingSource = nearest.quote ?? nearest.billing;
    const nearestRateText = nearest.shared === false
      ? tr('自有车辆 · 免费骑行', 'Owned · Free ride', t)
      : typeof nearest.rateText === 'string' && nearest.rateText.trim()
        ? translateExisting(nearest.rateText, t)
        : nearestRateKind
          ? describeSharedRateRule(nearestRateKind, { t, formatCoins })
          : nearestBillingSource
            ? describeBilling(nearestBillingSource, t)
            : Number.isFinite(nearest.hourlyRate)
              ? `${formatCoins(nearest.hourlyRate)}/${tr('小时', 'hr', t)}`
              : '';
    if (nearestRateText) {
      meta.append(createEl(doc, 'p', 'v7-mobility-billing v7-mobility-num', nearestRateText));
    }
    const nearestMinFare = nearest.shared === false
      ? null
      : (nearestRateKind ? quoteSharedRideFee(nearestRateKind, 1) : null);
    if (Number.isFinite(balance) && Number.isFinite(nearestMinFare) && balance < nearestMinFare) {
      const gap = formatYuanGap(nearestMinFare - balance);
      meta.append(createEl(
        doc,
        'p',
        'v7-mobility-hint v7-mobility-num',
        tr(
          `3 米外仅提供导航，抵达后将复核库存与余额（起步需 ${formatCoins(nearestMinFare)}，当前差 ¥${gap}）。`,
          `Navigation only beyond 3 m; inventory and balance (${formatCoins(nearestMinFare)} start fare, short by ¥${gap}) are re-checked on arrival.`,
          t
        )
      ));
    }
  } else {
    meta.append(createEl(
      doc,
      'p',
      'v7-mobility-hint',
      tr(
        '当前半径 250 米内无可用共享车辆，可步行前往主街停放点或点击刷新。',
        'No shared vehicles within 250 m. Walk to a main-street dock or tap refresh.',
        t
      )
    ));
  }

  const refreshSnapshot = classifyRefreshSnapshot({
    isUnloaded,
    hasVehicle,
    isInsufficientBalance,
    hasNearest,
    isCatalogNearest,
    candidate,
    nearest,
  });

  const inFlightRefresh = docRefreshState?.inFlight ?? null;
  const isExternalRefresh = !inFlightRefresh && (
    Boolean(refreshError) || (Number.isInteger(refreshSeq) && refreshSeq > 0)
  );
  let refreshStatusEl;
  if (inFlightRefresh) {
    refreshStatusEl = docRefreshState.statusEl ?? createRefreshStatusEl(doc);
    docRefreshState.statusEl = refreshStatusEl;
  } else if (isExternalRefresh && docRefreshState?.statusEl && docRefreshState.statusEl.isConnected !== false) {
    refreshStatusEl = docRefreshState.statusEl;
  } else {
    if (docRefreshState) {
      resetDocRefreshState(docRefreshState);
    }
    refreshStatusEl = createRefreshStatusEl(doc);
    if (docRefreshState) {
      docRefreshState.statusEl = refreshStatusEl;
    }
  }

  meta.append(refreshStatusEl);

  if (inFlightRefresh) {
    const prev = inFlightRefresh.prevSnapshot;
    const sameOutcome = Boolean(
      prev &&
      prev.kind === refreshSnapshot.kind &&
      prev.distance === refreshSnapshot.distance &&
      prev.source === refreshSnapshot.source
    );
    const feedback = refreshError
      ? formatRefreshFeedback({ kind: 'error' }, { seq: inFlightRefresh.seq, t, formatCoins })
      : formatRefreshFeedback(refreshSnapshot, {
          seq: inFlightRefresh.seq,
          sameOutcome,
          balance,
          t,
          formatCoins,
        });
    applyRefreshFeedback(refreshStatusEl, feedback, inFlightRefresh.seq);
    inFlightRefresh.nextCard = card;
    inFlightRefresh.nextStatusEl = refreshStatusEl;
  } else if (refreshError) {
    const errSeq = Number.isInteger(refreshSeq) && refreshSeq > 0 ? refreshSeq : 1;
    applyRefreshFeedback(
      refreshStatusEl,
      formatRefreshFeedback({ kind: 'error' }, { seq: errSeq, t, formatCoins }),
      errSeq
    );
  } else if (Number.isInteger(refreshSeq) && refreshSeq > 0) {
    if (docRefreshState) {
      docRefreshState.seq = refreshSeq;
      docRefreshState.lastExternalSeq = refreshSeq;
    }
    applyRefreshFeedback(
      refreshStatusEl,
      formatRefreshFeedback(refreshSnapshot, {
        seq: refreshSeq,
        sameOutcome: false,
        balance,
        t,
        formatCoins,
      }),
      refreshSeq
    );
  } else {
    applyRefreshFeedback(refreshStatusEl, null, 0);
  }

  card.append(meta);

  const actions = createEl(doc, 'div', 'v7-mobility-actions');
  const canRefresh = !hasVehicle && typeof onRefresh === 'function';
  const primaryBtn = createEl(
    doc,
    'button',
    'v7-mobility-primary',
    isInsufficientBalance
      ? tr('余额不足', 'Insufficient Balance', t)
      : hasVehicle
        ? tr('扫码骑走', 'Scan & Ride', t)
        : canRefresh
          ? tr('刷新附近车辆', 'Refresh Nearby Vehicles', t)
          : tr('走近停放点或已停放的车辆再扫码。', 'Walk closer to a dock or parked vehicle to scan.', t)
  );
  primaryBtn.type = 'button';
  primaryBtn.dataset.mobilityAction = hasVehicle ? 'ride' : 'refresh';
  primaryBtn.disabled = Boolean(busy) || isInsufficientBalance;
  if (busy) {
    primaryBtn.setAttribute('aria-busy', 'true');
  }
  if (inFlightRefresh) {
    inFlightRefresh.nextFocusTarget = primaryBtn;
  }
  if (hasVehicle && !isInsufficientBalance && typeof onRide === 'function') {
    primaryBtn.onclick = () => {
      if (busy) return;
      onRide(candidate);
    };
  } else if (canRefresh) {
    primaryBtn.onclick = () => {
      if (busy) return;
      const hadFocus = Boolean(doc && doc.activeElement === primaryBtn);
      const nextSeq = docRefreshState ? (docRefreshState.seq += 1) : 1;
      const attempt = {
        seq: nextSeq,
        prevSnapshot: refreshSnapshot,
        hadFocus,
        nextCard: null,
        nextStatusEl: null,
        nextFocusTarget: null,
      };
      if (docRefreshState) {
        docRefreshState.inFlight = attempt;
      }
      let result;
      try {
        result = onRefresh();
      } catch (_err) {
        if (docRefreshState && docRefreshState.inFlight === attempt) {
          docRefreshState.inFlight = null;
        }
        if (card.isConnected !== false) {
          applyRefreshFeedback(
            refreshStatusEl,
            formatRefreshFeedback({ kind: 'error' }, { seq: nextSeq, t, formatCoins }),
            nextSeq
          );
          restoreRefreshFocus(doc, primaryBtn, hadFocus, primaryBtn);
        }
        return;
      }
      if (docRefreshState && docRefreshState.inFlight === attempt) {
        docRefreshState.inFlight = null;
      }

      if (result && typeof result.then === 'function') {
        result.then(
          () => {
            if (docRefreshState && docRefreshState.seq !== nextSeq) return;
            if (!attempt.nextCard && card.isConnected !== false) {
              applyRefreshFeedback(
                refreshStatusEl,
                formatRefreshFeedback(refreshSnapshot, {
                  seq: nextSeq,
                  sameOutcome: true,
                  balance,
                  t,
                  formatCoins,
                }),
                nextSeq
              );
              restoreRefreshFocus(doc, primaryBtn, hadFocus, primaryBtn);
            }
          },
          () => {
            if (docRefreshState && docRefreshState.seq !== nextSeq) return;
            const targetCard = attempt.nextCard ?? card;
            const targetStatusEl = attempt.nextStatusEl ?? refreshStatusEl;
            const targetFocus = attempt.nextFocusTarget ?? primaryBtn;
            if (targetCard.isConnected !== false) {
              applyRefreshFeedback(
                targetStatusEl,
                formatRefreshFeedback({ kind: 'error' }, { seq: nextSeq, t, formatCoins }),
                nextSeq
              );
              restoreRefreshFocus(doc, targetFocus, hadFocus, primaryBtn);
            }
          }
        );
        return;
      }

      if (attempt.nextCard) {
        restoreRefreshFocus(doc, attempt.nextFocusTarget, hadFocus, primaryBtn);
      } else if (card.isConnected !== false) {
        applyRefreshFeedback(
          refreshStatusEl,
          formatRefreshFeedback(refreshSnapshot, {
            seq: nextSeq,
            sameOutcome: true,
            balance,
            t,
            formatCoins,
          }),
          nextSeq
        );
        restoreRefreshFocus(doc, primaryBtn, hadFocus, primaryBtn);
      }
    };
  } else if (!hasVehicle) {
    primaryBtn.disabled = true;
  }
  actions.append(primaryBtn);

  if (!hasVehicle && hasNearest && !isUnloaded && typeof onTrackNearest === 'function') {
    const trackBtn = createEl(
      doc,
      'button',
      'v7-mobility-secondary',
      trackingNearest
        ? tr('正在导航至最近停放点', 'Navigating to Nearest Dock', t)
        : tr('追踪最近停放点', 'Track Nearest Dock', t)
    );
    trackBtn.type = 'button';
    trackBtn.dataset.mobilityAction = 'track-nearest';
    trackBtn.dataset.dockSource = isCatalogNearest ? 'catalog' : (nearest.source || 'active');
    trackBtn.disabled = Boolean(busy);
    if (busy) trackBtn.setAttribute('aria-busy', 'true');
    if (trackingNearest) trackBtn.setAttribute('aria-pressed', 'true');
    trackBtn.onclick = () => {
      if (busy) return;
      onTrackNearest({
        ...nearest,
        source: isCatalogNearest ? 'catalog' : (nearest.source || 'active'),
        requiresArrivalCheck: true,
      });
    };
    actions.append(trackBtn);
  }

  if (nearShop && selected !== 'bike') {
    const dealerBtn = createEl(doc, 'button', 'v7-mobility-secondary', tr('车行提车', 'Dealership Pickup', t));
    dealerBtn.type = 'button';
    dealerBtn.dataset.mobilityAction = 'dealer-pickup';
    dealerBtn.disabled = Boolean(busy);
    if (busy) dealerBtn.setAttribute('aria-busy', 'true');
    if (typeof onDealerPickup === 'function') {
      dealerBtn.onclick = () => {
        if (busy) return;
        onDealerPickup();
      };
    }
    actions.append(dealerBtn);
  }

  card.append(actions);
  return card;
}

function formatYuanGap(amount) {
  const safe = Math.max(0, Math.ceil(amount * 100) / 100);
  return Number.isInteger(safe) ? String(safe) : safe.toFixed(2).replace(/\.?0+$/, '');
}

function resolveTaxiRequiredFare(quote, state) {
  if (typeof quote === 'number' && Number.isFinite(quote) && quote > 0) return quote;
  if (quote && typeof quote === 'object') {
    for (const key of ['startFare', 'baseFare', 'fareYuan', 'meterFare', 'amount', 'fare']) {
      if (Number.isFinite(quote[key]) && quote[key] > 0) return quote[key];
    }
  }
  if (Number.isFinite(state?.startFare) && state.startFare > 0) return state.startFare;
  if (Number.isFinite(state?.fareYuan) && state.fareYuan > 0) return state.fareYuan;
  return null;
}

export function resolveTaxiSheetStatus({
  quote = null,
  state = null,
  balance = null,
  serviceAvailable = true,
} = {}) {
  const status = state?.status ?? 'idle';
  const isActive = ACTIVE_TAXI_STATUSES.has(status);
  const effectiveBalance = Number.isFinite(balance)
    ? balance
    : (Number.isFinite(state?.balance) ? state.balance : null);
  const requiredFare = resolveTaxiRequiredFare(quote, state);
  const hasServiceIssue = serviceAvailable === false
    || state?.serviceAvailable === false
    || status === 'unavailable'
    || Boolean(state?.error);

  if (isActive) {
    return { mode: 'active', requiredFare, balance: effectiveBalance, deficit: 0, canRequest: false };
  }
  if (status === 'planning') {
    return { mode: 'planning', requiredFare, balance: effectiveBalance, deficit: 0, canRequest: false };
  }
  if (hasServiceIssue) {
    return { mode: 'unavailable', requiredFare, balance: effectiveBalance, deficit: 0, canRequest: false };
  }
  if (requiredFare === null) {
    return { mode: 'quote-pending', requiredFare: null, balance: effectiveBalance, deficit: 0, canRequest: false };
  }
  if (effectiveBalance !== null && effectiveBalance < requiredFare) {
    return {
      mode: 'insufficient-balance',
      requiredFare,
      balance: effectiveBalance,
      deficit: requiredFare - effectiveBalance,
      canRequest: false,
    };
  }
  if (state?.disabled) {
    return { mode: 'unavailable', requiredFare, balance: effectiveBalance, deficit: 0, canRequest: false };
  }
  return { mode: 'ready', requiredFare, balance: effectiveBalance, deficit: 0, canRequest: true };
}

/**
 * Builds the taxi dispatch & status sheet element using pure DOM APIs.
 */
export function buildTaxiSheet(doc, {
  quote = null,
  state = null,
  balance = null,
  serviceAvailable = true,
  t,
  formatCoins = defaultFormatCoins,
  onRequest,
  onCancel,
  onOpenDelivery,
} = {}) {
  const docRefreshState = getDocRefreshState(doc);
  if (docRefreshState && !docRefreshState.inFlight) {
    resetDocRefreshState(docRefreshState);
  }
  const status = state?.status ?? 'idle';
  const resolved = resolveTaxiSheetStatus({ quote, state, balance, serviceAvailable });
  const canCancel = CANCELLABLE_TAXI_STATUSES.has(status) || Boolean(state?.cancellable);
  const deficitText = resolved.deficit > 0 ? formatYuanGap(resolved.deficit) : '';

  const card = createEl(doc, 'section', 'v7-mobility-card v7-mobility-taxi');
  card.dataset.sheet = 'taxi';
  card.dataset.mode = resolved.mode;

  const head = createEl(doc, 'header', 'v7-mobility-head');
  const icon = createVehicleIcon(doc, 'taxi');
  const titleText = translateExisting(state?.tierLabel ?? state?.vehicleName ?? '打车出行', t);
  const title = createEl(doc, 'h3', 'v7-mobility-title', titleText);
  let pillText;
  if (resolved.mode === 'active') pillText = tr('行程中', 'In Trip', t);
  else if (resolved.mode === 'planning') pillText = tr('规划中', 'Planning', t);
  else if (resolved.mode === 'quote-pending') pillText = tr('待报价', 'No Quote', t);
  else if (resolved.mode === 'insufficient-balance') {
    pillText = tr('余额不足', 'Low balance', t);
  } else if (resolved.mode === 'unavailable') pillText = tr('暂不可呼叫', 'Unavailable', t);
  else pillText = tr('可呼叫', 'Available', t);
  const statusPill = createEl(doc, 'span', 'v7-mobility-pill', pillText);
  statusPill.dataset.status = resolved.mode;
  head.append(icon, title, statusPill);
  card.append(head);

  const meta = createEl(doc, 'div', 'v7-mobility-meta');
  const billingLine = describeBilling(quote, t);
  if (billingLine) {
    meta.append(createEl(doc, 'p', 'v7-mobility-billing v7-mobility-num', billingLine));
  } else if (Number.isFinite(state?.fareYuan)) {
    meta.append(createEl(doc, 'p', 'v7-mobility-billing v7-mobility-num', formatCoins(state.fareYuan)));
  }

  if (resolved.mode === 'quote-pending') {
    meta.append(createEl(
      doc,
      'p',
      'v7-mobility-hint',
      tr('尚未获取到有效报价，请先选择目的地后再呼叫。', 'No fare quote yet. Select a destination before requesting.', t)
    ));
  } else if (resolved.mode === 'insufficient-balance') {
    meta.append(createEl(
      doc,
      'p',
      'v7-mobility-hint v7-mobility-num',
      tr(
        `当前余额 ${formatCoins(resolved.balance)}，起步/预估需 ${formatCoins(resolved.requiredFare)}，还差 ¥${deficitText}。`,
        `Balance ${formatCoins(resolved.balance)} is below the ${formatCoins(resolved.requiredFare)} fare (short ¥${deficitText}).`,
        t
      )
    ));
  }

  if (state?.line) {
    const statusLine = createEl(doc, 'p', 'v7-mobility-status', translateExisting(state.line, t));
    statusLine.setAttribute('role', 'status');
    meta.append(statusLine);
  }
  card.append(meta);

  const actions = createEl(doc, 'div', 'v7-mobility-actions');
  let requestLabel;
  if (resolved.mode === 'active') requestLabel = tr('行程进行中', 'Trip in Progress', t);
  else if (resolved.mode === 'planning') requestLabel = tr('正在规划路线…', 'Planning Route…', t);
  else if (resolved.mode === 'quote-pending') requestLabel = tr('暂无报价', 'No Quote Yet', t);
  else if (resolved.mode === 'insufficient-balance') {
    requestLabel = tr('余额不足', 'Insufficient Balance', t);
  } else if (resolved.mode === 'unavailable') requestLabel = tr('暂不可呼叫', 'Unavailable', t);
  else requestLabel = tr('立即呼叫', 'Request Ride', t);
  const requestBtn = createEl(doc, 'button', 'v7-mobility-primary', requestLabel);
  requestBtn.type = 'button';
  requestBtn.dataset.mobilityAction = 'request';
  requestBtn.dataset.taxiMode = resolved.mode;
  requestBtn.disabled = !resolved.canRequest;
  if (typeof onRequest === 'function') {
    requestBtn.onclick = () => {
      if (!resolved.canRequest) return;
      onRequest();
    };
  }
  actions.append(requestBtn);

  if (resolved.mode === 'insufficient-balance' && typeof onOpenDelivery === 'function') {
    const earnBtn = createEl(
      doc,
      'button',
      'v7-mobility-secondary',
      tr('去顺路跑腿挣钱', 'Earn via Nearby Delivery', t)
    );
    earnBtn.type = 'button';
    earnBtn.dataset.mobilityAction = 'open-delivery';
    earnBtn.onclick = () => {
      onOpenDelivery({
        deficit: resolved.deficit,
        requiredFare: resolved.requiredFare,
        balance: resolved.balance,
      });
    };
    actions.append(earnBtn);
  }

  if (canCancel) {
    const cancelBtn = createEl(doc, 'button', 'v7-mobility-secondary', tr('取消叫车', 'Cancel Ride', t));
    cancelBtn.type = 'button';
    cancelBtn.dataset.mobilityAction = 'cancel';
    if (typeof onCancel === 'function') {
      cancelBtn.onclick = () => onCancel();
    }
    actions.append(cancelBtn);
  }

  card.append(actions);
  return card;
}
