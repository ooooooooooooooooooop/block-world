import { localizedText } from './i18n.mjs';
import { SHARED_MOBILITY_RATES, quoteSharedRideFee } from './economy-catalog.mjs';
import { vehicleSpec } from './vehicle-contract.mjs';

const ACTIVE_TAXI_STATUSES = new Set(['dispatching', 'arriving', 'boarding', 'riding']);
const CANCELLABLE_TAXI_STATUSES = new Set(['dispatching', 'arriving', 'boarding']);
const SHARED_RIDE_METERS = new WeakMap();
const DOC_REFRESH_STATES = new WeakMap();
const TAXI_SHEET_BINDINGS = new WeakMap();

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

export function describeSharedRateRule(kind, { t, formatCoins = defaultFormatCoins } = {}) {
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

export function classifySharedDistanceTier(distance) {
  if (!Number.isFinite(distance) || distance < 0) return 'unknown';
  if (distance <= 3) return 'scannable';
  if (distance <= 50) return 'nearby';
  return 'far';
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
  onOpenDelivery,
  onSelectVehicle,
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
  const rawCandidateDistance = Number.isFinite(candidate?.distance) && candidate.distance >= 0 ? candidate.distance : null;
  const isBeyondScanLimit = Boolean(
    candidate?.vehicleKind &&
    candidate?.shared !== false &&
    rawCandidateDistance !== null &&
    rawCandidateDistance > 3
  );
  const hasVehicle = !isResourceUnready && Boolean(candidate?.vehicleKind) && !isBeyondScanLimit;
  const nearest = candidate?.nearestVehicle ?? (isBeyondScanLimit ? candidate : null);
  const nearestDistance = Number.isFinite(nearest?.distance) && nearest.distance >= 0 ? nearest.distance : null;
  const hasNearest = Boolean(!hasVehicle && nearest && nearestDistance !== null);
  const distanceTier = hasVehicle
    ? 'scannable'
    : hasNearest
      ? classifySharedDistanceTier(nearestDistance)
      : 'unknown';
  const isNearbyDistance = distanceTier === 'nearby';
  const isFarDistance = distanceTier === 'far';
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
  card.dataset.distanceTier = distanceTier;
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
  const nearestMetersLabel = hasNearest ? Math.round(nearestDistance) : null;
  const titleText = isUnloaded
    ? tr('附近街区加载中', 'Loading nearby area', t)
    : hasVehicle
      ? translateExisting(candidate.label ?? candidate.name ?? '停放的车辆', t)
      : hasNearest
        ? (isFarDistance
          ? (isCatalogNearest
            ? tr(`最近停放点约 ${nearestMetersLabel} 米`, `Nearest dock ~${nearestMetersLabel} m`, t)
            : tr(`最近车辆约 ${nearestMetersLabel} 米`, `Nearest vehicle ~${nearestMetersLabel} m`, t))
          : isNearbyDistance
            ? (isCatalogNearest
              ? tr('附近有停放点', 'Dock nearby', t)
              : tr('附近有车（超出 3 米扫码范围）', 'Vehicle nearby (beyond 3 m scan range)', t))
            : (isCatalogNearest
              ? tr('停放点在 3 米内', 'Dock within 3 m', t)
              : tr('车辆在 3 米内', 'Vehicle within 3 m', t)))
        : tr('暂无可用车辆', 'No available vehicle', t);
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

  if (!isUnloaded) {
    const modeSwitch = createEl(doc, 'div', 'v7-mobility-mode-switch');
    modeSwitch.setAttribute('role', 'group');
    modeSwitch.setAttribute('aria-label', tr('选择共享车型', 'Choose shared vehicle', t));
    const currentMode = selected === 'ebike' || selected === 'shared-ebike' ? 'ebike' : 'bike';
    if (!card.dataset.selectedVehicle) {
      card.dataset.selectedVehicle = currentMode;
    }
    const modeButtons = [];
    for (const [modeId, zhLabel, enLabel] of [
      ['bike', '共享单车', 'Shared Bike'],
      ['ebike', '共享电单车', 'Shared E-Bike'],
    ]) {
      const btn = createEl(doc, 'button', 'v7-mobility-mode-btn', tr(zhLabel, enLabel, t));
      btn.type = 'button';
      btn.dataset.mobilitySelect = modeId;
      const isSelected = currentMode === modeId;
      btn.setAttribute('aria-pressed', isSelected ? 'true' : 'false');
      if (isSelected) btn.classList.add('is-active');
      btn.onclick = () => {
        const nextKind = modeId === 'ebike' ? 'shared-ebike' : 'shared-bike';
        card.dataset.selectedVehicle = modeId;
        for (const other of modeButtons) {
          const active = other.dataset.mobilitySelect === modeId;
          other.setAttribute('aria-pressed', active ? 'true' : 'false');
          other.classList.toggle('is-active', active);
        }
        const billingEl = card.querySelector('.v7-mobility-billing');
        const nextRateRule = describeSharedRateRule(nextKind, { t, formatCoins });
        if (billingEl && nextRateRule) {
          billingEl.textContent = nextRateRule;
        }
        if (typeof onSelectVehicle === 'function') {
          onSelectVehicle(nextKind);
        }
      };
      modeButtons.push(btn);
      modeSwitch.append(btn);
    }
    card.append(modeSwitch);
  }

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
    const fallbackKind = selected === 'ebike' || selected === 'shared-ebike' ? 'shared-ebike' : 'shared-bike';
    const nearestRateText = nearest.shared === false
      ? tr('自有车辆 · 免费骑行', 'Owned · Free ride', t)
      : nearestRateKind
        ? describeSharedRateRule(nearestRateKind, { t, formatCoins })
        : typeof nearest.rateText === 'string' && nearest.rateText.trim()
          ? translateExisting(nearest.rateText, t)
          : nearestBillingSource
            ? describeBilling(nearestBillingSource, t)
            : Number.isFinite(nearest.hourlyRate)
              ? `${formatCoins(nearest.hourlyRate)}/${tr('小时', 'hr', t)}`
              : describeSharedRateRule(fallbackKind, { t, formatCoins });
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
    const selectedKind = selected === 'ebike' || selected === 'shared-ebike' ? 'shared-ebike' : 'shared-bike';
    const selectedRateRule = describeSharedRateRule(selectedKind, { t, formatCoins });
    if (selectedRateRule) {
      meta.append(createEl(doc, 'p', 'v7-mobility-billing v7-mobility-num', selectedRateRule));
    }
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

  if (isInsufficientBalance && typeof onOpenDelivery === 'function') {
    const earnBtn = createEl(doc, 'button', 'v7-mobility-secondary', tr('去顺路跑腿挣钱', 'Earn via Nearby Delivery', t));
    earnBtn.type = 'button';
    earnBtn.dataset.mobilityAction = 'open-delivery';
    earnBtn.onclick = () => {
      if (busy) return;
      const deficit = Number.isFinite(minStartFare) && Number.isFinite(balance)
        ? Math.max(0, minStartFare - balance)
        : null;
      onOpenDelivery({ deficit, requiredFare: minStartFare, balance });
    };
    actions.append(earnBtn);
  }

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
        id: nearest.id ?? nearest.dockId ?? nearest.vehicleId ?? null,
        x: nearest.x ?? nearest.position?.x ?? nearest.world?.x,
        z: nearest.z ?? nearest.position?.z ?? nearest.world?.z,
        label: nearest.label ?? nearest.name ?? '',
        interactionRadius: Number.isFinite(nearest.interactionRadius)
          ? nearest.interactionRadius
          : (Number.isFinite(nearest.radius) ? nearest.radius : 3),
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

function formatEtaDuration(seconds, t) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const rounded = Math.max(0, Math.round(seconds));
  if (rounded < 60) {
    return tr(`约 ${rounded} 秒`, `~${rounded}s`, t);
  }
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return secs > 0
    ? tr(`约 ${mins} 分 ${secs} 秒`, `~${mins}m ${secs}s`, t)
    : tr(`约 ${mins} 分钟`, `~${mins} min`, t);
}

function resolveTaxiRequiredFare(quote, state, preflight) {
  if (Number.isFinite(preflight?.requiredFare) && preflight.requiredFare > 0) return preflight.requiredFare;
  if (typeof quote === 'number' && Number.isFinite(quote) && quote > 0) return quote;
  if (quote && typeof quote === 'object') {
    for (const key of ['requiredFare', 'startFare', 'baseFare', 'fareYuan', 'meterFare', 'amount', 'fare']) {
      if (Number.isFinite(quote[key]) && quote[key] > 0) return quote[key];
    }
  }
  if (Number.isFinite(state?.requiredFare) && state.requiredFare > 0) return state.requiredFare;
  if (Number.isFinite(state?.startFare) && state.startFare > 0) return state.startFare;
  if (Number.isFinite(state?.fareYuan) && state.fareYuan > 0) return state.fareYuan;
  return null;
}

export function resolveTaxiSheetStatus({
  quote = null,
  state = null,
  balance = null,
  serviceAvailable = true,
  preflight = null,
} = {}) {
  const effectivePreflight = preflight ?? state?.preflight ?? null;
  const status = state?.status ?? 'idle';
  const isActive = ACTIVE_TAXI_STATUSES.has(status);
  const effectiveBalance = Number.isFinite(balance)
    ? balance
    : (Number.isFinite(effectivePreflight?.balance)
      ? effectivePreflight.balance
      : (Number.isFinite(state?.balance) ? state.balance : null));
  const requiredFare = resolveTaxiRequiredFare(quote, state, effectivePreflight);
  const pickupPoint = effectivePreflight?.pickupPoint ?? state?.pickupPoint ?? null;
  const pickupWalkMeters = Number.isFinite(effectivePreflight?.pickupWalkMeters)
    ? effectivePreflight.pickupWalkMeters
    : (Number.isFinite(state?.pickupWalkMeters) ? state.pickupWalkMeters : null);
  const dropoffPoint = effectivePreflight?.dropoffPoint ?? state?.dropoffPoint ?? null;
  const walkRemainderMeters = Number.isFinite(effectivePreflight?.walkRemainderMeters)
    ? effectivePreflight.walkRemainderMeters
    : (Number.isFinite(state?.walkRemainderMeters) ? state.walkRemainderMeters : 0);
  const baseExtras = {
    reasonText: effectivePreflight?.reasonText ?? state?.reasonText ?? '',
    pickupPoint,
    pickupWalkMeters,
    dropoffPoint,
    walkRemainderMeters,
    stale: Boolean(effectivePreflight?.stale),
    quoteVersion: effectivePreflight?.quoteVersion ?? null,
  };
  const hasServiceIssue = serviceAvailable === false
    || state?.serviceAvailable === false
    || status === 'unavailable'
    || Boolean(state?.error);

  if (isActive) {
    return {
      mode: 'active',
      preflightStatus: 'active',
      requiredFare,
      balance: effectiveBalance,
      deficit: 0,
      canRequest: false,
      ...baseExtras,
    };
  }
  if (status === 'planning') {
    return {
      mode: 'planning',
      preflightStatus: 'checking',
      requiredFare,
      balance: effectiveBalance,
      deficit: 0,
      canRequest: false,
      ...baseExtras,
    };
  }
  if (hasServiceIssue) {
    return {
      mode: 'unavailable',
      preflightStatus: 'pickup-unavailable',
      requiredFare,
      balance: effectiveBalance,
      deficit: 0,
      canRequest: false,
      ...baseExtras,
    };
  }

  if (effectivePreflight && typeof effectivePreflight === 'object') {
    if (effectivePreflight.stale || effectivePreflight.status === 'checking') {
      return {
        mode: 'checking',
        preflightStatus: 'checking',
        requiredFare,
        balance: effectiveBalance,
        deficit: 0,
        canRequest: false,
        ...baseExtras,
      };
    }
    if (effectivePreflight.status === 'pickup-unavailable') {
      return {
        mode: 'pickup-unavailable',
        preflightStatus: 'pickup-unavailable',
        requiredFare,
        balance: effectiveBalance,
        deficit: 0,
        canRequest: false,
        ...baseExtras,
      };
    }
    if (effectivePreflight.status === 'unreachable') {
      return {
        mode: 'unreachable',
        preflightStatus: 'unreachable',
        requiredFare,
        balance: effectiveBalance,
        deficit: 0,
        canRequest: false,
        ...baseExtras,
      };
    }
    if (effectivePreflight.status === 'insufficient-funds') {
      const deficit = Number.isFinite(effectivePreflight.deficit)
        ? effectivePreflight.deficit
        : (requiredFare !== null && effectiveBalance !== null ? Math.max(0, requiredFare - effectiveBalance) : 0);
      return {
        mode: 'insufficient-balance',
        preflightStatus: 'insufficient-funds',
        requiredFare,
        balance: effectiveBalance,
        deficit,
        canRequest: false,
        ...baseExtras,
      };
    }
    if (effectivePreflight.status !== 'callable' || !effectivePreflight.callable) {
      return {
        mode: 'unavailable',
        preflightStatus: effectivePreflight.status ?? 'pickup-unavailable',
        requiredFare,
        balance: effectiveBalance,
        deficit: 0,
        canRequest: false,
        ...baseExtras,
      };
    }
  }

  if (status === 'checking') {
    return {
      mode: 'checking',
      preflightStatus: 'checking',
      requiredFare,
      balance: effectiveBalance,
      deficit: 0,
      canRequest: false,
      ...baseExtras,
    };
  }
  if (state?.pickupAvailable === false || state?.roadEligible === false) {
    return {
      mode: 'pickup-unavailable',
      preflightStatus: 'pickup-unavailable',
      requiredFare,
      balance: effectiveBalance,
      deficit: 0,
      canRequest: false,
      ...baseExtras,
    };
  }
  if (state?.reachable === false || state?.routeReachable === false) {
    return {
      mode: 'unreachable',
      preflightStatus: 'unreachable',
      requiredFare,
      balance: effectiveBalance,
      deficit: 0,
      canRequest: false,
      ...baseExtras,
    };
  }
  if (requiredFare === null) {
    return {
      mode: 'quote-pending',
      preflightStatus: 'checking',
      requiredFare: null,
      balance: effectiveBalance,
      deficit: 0,
      canRequest: false,
      ...baseExtras,
    };
  }
  if (effectiveBalance !== null && effectiveBalance < requiredFare) {
    return {
      mode: 'insufficient-balance',
      preflightStatus: 'insufficient-funds',
      requiredFare,
      balance: effectiveBalance,
      deficit: requiredFare - effectiveBalance,
      canRequest: false,
      ...baseExtras,
    };
  }
  if (state?.disabled) {
    return {
      mode: 'unavailable',
      preflightStatus: 'pickup-unavailable',
      requiredFare,
      balance: effectiveBalance,
      deficit: 0,
      canRequest: false,
      ...baseExtras,
    };
  }
  return {
    mode: 'ready',
    preflightStatus: 'callable',
    requiredFare,
    balance: effectiveBalance,
    deficit: 0,
    canRequest: true,
    ...baseExtras,
  };
}

function getTaxiPillLabel(mode, t) {
  if (mode === 'active') return tr('行程中', 'In Trip', t);
  if (mode === 'planning') return tr('规划中', 'Planning', t);
  if (mode === 'checking') return tr('检查中', 'Checking', t);
  if (mode === 'pickup-unavailable') return tr('不可接驾', 'No Pickup', t);
  if (mode === 'unreachable') return tr('不可达', 'Unreachable', t);
  if (mode === 'quote-pending') return tr('待报价', 'No Quote', t);
  if (mode === 'insufficient-balance') return tr('余额不足', 'Low balance', t);
  if (mode === 'unavailable') return tr('暂不可呼叫', 'Unavailable', t);
  return tr('可呼叫', 'Available', t);
}

function getTaxiRequestLabel(mode, t) {
  if (mode === 'active') return tr('行程进行中', 'Trip in Progress', t);
  if (mode === 'planning') return tr('正在规划路线…', 'Planning Route…', t);
  if (mode === 'checking') return tr('正在检查接驾条件…', 'Checking Pickup…', t);
  if (mode === 'pickup-unavailable') return tr('当前位置不可接驾', 'Pickup Unavailable', t);
  if (mode === 'unreachable') return tr('目的地不可达', 'Unreachable', t);
  if (mode === 'quote-pending') return tr('暂无报价', 'No Quote Yet', t);
  if (mode === 'insufficient-balance') return tr('余额不足', 'Insufficient Balance', t);
  if (mode === 'unavailable') return tr('暂不可呼叫', 'Unavailable', t);
  return tr('立即呼叫', 'Request Ride', t);
}

function buildTaxiHintText(resolved, formatCoins, t) {
  const deficitText = resolved.deficit > 0 ? formatYuanGap(resolved.deficit) : '';
  if (resolved.mode === 'checking') {
    return resolved.reasonText
      ? translateExisting(resolved.reasonText, t)
      : tr('正在核验接驾道路、路线与车费…', 'Verifying pickup road, route, and fare…', t);
  }
  if (resolved.mode === 'pickup-unavailable') {
    if (resolved.reasonText) return translateExisting(resolved.reasonText, t);
    if (resolved.pickupPoint && Number.isFinite(resolved.pickupWalkMeters)) {
      const label = resolved.pickupPoint.label
        ? translateExisting(resolved.pickupPoint.label, t)
        : tr('附近可上车点', 'nearest pickup spot', t);
      return tr(
        `当前位置不可接驾，建议步行约 ${Math.round(resolved.pickupWalkMeters)} 米至${label}。`,
        `Pickup unavailable here. Walk ~${Math.round(resolved.pickupWalkMeters)} m to ${label}.`,
        t
      );
    }
    return tr('当前位置不可接驾，请移动到附近可通车道路旁。', 'Pickup unavailable here. Move to a nearby road.', t);
  }
  if (resolved.mode === 'unreachable') {
    return resolved.reasonText
      ? translateExisting(resolved.reasonText, t)
      : tr('未找到可通车路线，请换一个目的地或上车点。', 'No drivable route found. Choose another destination.', t);
  }
  if (resolved.mode === 'quote-pending') {
    return tr('尚未获取到有效报价，请先选择目的地后再呼叫。', 'No fare quote yet. Select a destination before requesting.', t);
  }
  if (resolved.mode === 'insufficient-balance') {
    const balanceDisplay = resolved.balance === null ? formatCoins(0) : formatCoins(resolved.balance);
    return tr(
      `当前余额 ${balanceDisplay}，起步/预估需 ${formatCoins(resolved.requiredFare)}，还差 ¥${deficitText}。`,
      `Balance ${balanceDisplay} is below the ${formatCoins(resolved.requiredFare)} fare (short ¥${deficitText}).`,
      t
    );
  }
  return '';
}

function buildTaxiProgressText(state, t) {
  if (!state || !ACTIVE_TAXI_STATUSES.has(state.status)) return '';
  const hasRemaining = Number.isFinite(state.remainingMeters) && state.remainingMeters >= 0;
  if (!hasRemaining && !state.stalled) return '';
  const remMeters = hasRemaining ? Math.round(state.remainingMeters) : null;
  if (state.stalled) {
    return remMeters !== null
      ? tr(`前方拥堵停滞 · 剩余约 ${remMeters} 米 · 暂不估算时间`, `Traffic stalled · ~${remMeters} m left · ETA paused`, t)
      : tr('前方拥堵停滞 · 暂不估算时间', 'Traffic stalled · ETA paused', t);
  }
  const etaText = Number.isFinite(state.etaSeconds) ? formatEtaDuration(state.etaSeconds, t) : '';
  if (remMeters !== null && etaText) {
    return tr(`剩余约 ${remMeters} 米 · 预计 ${etaText}`, `~${remMeters} m left · ETA ${etaText}`, t);
  }
  if (remMeters !== null) {
    return tr(`剩余约 ${remMeters} 米`, `~${remMeters} m left`, t);
  }
  return '';
}

function removeChildNode(parent, child) {
  if (!parent || !child) return;
  if (typeof child.remove === 'function') {
    child.remove();
    return;
  }
  if (Array.isArray(parent.children)) {
    const idx = parent.children.indexOf(child);
    if (idx >= 0) parent.children.splice(idx, 1);
  }
}

function insertNodeAt(parent, child, index) {
  if (!parent || !child) return;
  if (typeof parent.insertBefore === 'function' && parent.children) {
    const ref = parent.children[index] ?? null;
    if (ref === child) return;
    parent.insertBefore(child, ref);
    return;
  }
  if (Array.isArray(parent.children)) {
    const existing = parent.children.indexOf(child);
    if (existing >= 0) parent.children.splice(existing, 1);
    const bounded = Math.max(0, Math.min(index, parent.children.length));
    parent.children.splice(bounded, 0, child);
  } else {
    parent.append(child);
  }
}

function syncOptionalChild(parent, existing, shouldShow, createFn, updateFn) {
  if (!shouldShow) {
    if (existing) removeChildNode(parent, existing);
    return null;
  }
  const node = existing ?? createFn();
  updateFn(node);
  if (!existing) parent.append(node);
  return node;
}

function applyTaxiSheetUpdate(binding, {
  quote = null,
  state = null,
  balance = null,
  serviceAvailable = true,
  preflight = null,
  t,
  formatCoins = defaultFormatCoins,
  onRequest,
  onCancel,
  onOpenDelivery,
  onWalkToPickup,
} = {}) {
  const { doc, card, title, statusPill, meta, actions, requestBtn } = binding;
  const previousActive = doc?.activeElement ?? null;
  const focusWasOnRequest = previousActive === requestBtn;
  const focusWasOnEarn = Boolean(binding.earnBtn && previousActive === binding.earnBtn);
  const focusWasOnCancel = Boolean(binding.cancelBtn && previousActive === binding.cancelBtn);

  const status = state?.status ?? 'idle';
  const resolved = resolveTaxiSheetStatus({ quote, state, balance, serviceAvailable, preflight });
  const canCancel = CANCELLABLE_TAXI_STATUSES.has(status) || Boolean(state?.cancellable);

  card.dataset.sheet = 'taxi';
  card.dataset.mode = resolved.mode;
  card.dataset.preflightStatus = resolved.preflightStatus;
  card.dataset.callable = resolved.canRequest ? 'true' : 'false';
  if (resolved.quoteVersion !== null) {
    card.dataset.quoteVersion = String(resolved.quoteVersion);
  }

  title.textContent = translateExisting(state?.tierLabel ?? state?.vehicleName ?? '打车出行', t);
  statusPill.textContent = getTaxiPillLabel(resolved.mode, t);
  statusPill.dataset.status = resolved.mode;
  statusPill.dataset.callable = resolved.canRequest ? 'true' : 'false';

  const billingLine = describeBilling(quote, t);
  const billingText = billingLine || (Number.isFinite(state?.fareYuan) ? formatCoins(state.fareYuan) : '');
  binding.billingEl = syncOptionalChild(
    meta,
    binding.billingEl,
    Boolean(billingText),
    () => createEl(doc, 'p', 'v7-mobility-billing v7-mobility-num'),
    el => { el.textContent = billingText; }
  );

  const hintText = buildTaxiHintText(resolved, formatCoins, t);
  binding.hintEl = syncOptionalChild(
    meta,
    binding.hintEl,
    Boolean(hintText),
    () => createEl(doc, 'p', 'v7-mobility-hint'),
    el => {
      el.className = resolved.mode === 'insufficient-balance'
        ? 'v7-mobility-hint v7-mobility-num'
        : 'v7-mobility-hint';
      el.textContent = hintText;
    }
  );

  const walkRem = Number.isFinite(resolved.walkRemainderMeters) && resolved.walkRemainderMeters > 0
    ? Math.round(resolved.walkRemainderMeters)
    : 0;
  const dropoffText = walkRem > 0
    ? tr(`车辆停靠合法下客处，下车后需步行约 ${walkRem} 米。`, `Stops at legal drop-off; walk ~${walkRem} m after alighting.`, t)
    : '';
  binding.dropoffEl = syncOptionalChild(
    meta,
    binding.dropoffEl,
    Boolean(dropoffText),
    () => {
      const el = createEl(doc, 'p', 'v7-mobility-hint v7-mobility-dropoff-hint');
      el.dataset.taxiDropoff = 'true';
      return el;
    },
    el => {
      el.dataset.walkRemainderMeters = String(walkRem);
      el.textContent = dropoffText;
    }
  );

  const progressText = buildTaxiProgressText(state, t);
  binding.progressEl = syncOptionalChild(
    meta,
    binding.progressEl,
    Boolean(progressText),
    () => {
      const el = createEl(doc, 'p', 'v7-mobility-status v7-mobility-progress');
      el.dataset.taxiProgress = 'true';
      el.setAttribute('role', 'status');
      return el;
    },
    el => {
      el.dataset.stalled = state?.stalled ? 'true' : 'false';
      if (Number.isFinite(state?.remainingMeters)) {
        el.dataset.remainingMeters = String(Math.round(state.remainingMeters));
      }
      el.textContent = progressText;
    }
  );

  const statusLineText = state?.line ? translateExisting(state.line, t) : '';
  binding.statusLineEl = syncOptionalChild(
    meta,
    binding.statusLineEl,
    Boolean(statusLineText),
    () => {
      const el = createEl(doc, 'p', 'v7-mobility-status');
      el.setAttribute('role', 'status');
      return el;
    },
    el => { el.textContent = statusLineText; }
  );

  // Keep primary requestBtn anchored at index 0 in actions so balance/state updates never shift button position.
  requestBtn.textContent = getTaxiRequestLabel(resolved.mode, t);
  requestBtn.dataset.mobilityAction = 'request';
  requestBtn.dataset.taxiMode = resolved.mode;
  requestBtn.disabled = !resolved.canRequest;
  requestBtn.onclick = typeof onRequest === 'function'
    ? () => {
        if (!resolved.canRequest) return;
        onRequest();
      }
    : null;
  insertNodeAt(actions, requestBtn, 0);

  const showWalkPickup = resolved.mode === 'pickup-unavailable'
    && Boolean(resolved.pickupPoint)
    && typeof onWalkToPickup === 'function';
  binding.walkPickupBtn = syncOptionalChild(
    actions,
    binding.walkPickupBtn,
    showWalkPickup,
    () => {
      const btn = createEl(doc, 'button', 'v7-mobility-secondary');
      btn.type = 'button';
      btn.dataset.mobilityAction = 'walk-to-pickup';
      return btn;
    },
    btn => {
      btn.textContent = tr('步行至可上车点', 'Walk to Pickup Spot', t);
      btn.onclick = () => onWalkToPickup(resolved.pickupPoint);
    }
  );

  const showEarn = resolved.mode === 'insufficient-balance' && typeof onOpenDelivery === 'function';
  binding.earnBtn = syncOptionalChild(
    actions,
    binding.earnBtn,
    showEarn,
    () => {
      const btn = createEl(doc, 'button', 'v7-mobility-secondary');
      btn.type = 'button';
      btn.dataset.mobilityAction = 'open-delivery';
      return btn;
    },
    btn => {
      btn.textContent = tr('去顺路跑腿挣钱', 'Earn via Nearby Delivery', t);
      btn.onclick = () => {
        onOpenDelivery({
          deficit: resolved.deficit,
          requiredFare: resolved.requiredFare,
          balance: resolved.balance,
        });
      };
    }
  );

  binding.cancelBtn = syncOptionalChild(
    actions,
    binding.cancelBtn,
    canCancel,
    () => {
      const btn = createEl(doc, 'button', 'v7-mobility-secondary');
      btn.type = 'button';
      btn.dataset.mobilityAction = 'cancel';
      return btn;
    },
    btn => {
      btn.textContent = tr('取消叫车', 'Cancel Ride', t);
      btn.onclick = typeof onCancel === 'function' ? () => onCancel() : null;
    }
  );

  // Restore focus cleanly when balance or preflight updates in place.
  if (focusWasOnRequest) {
    if (!requestBtn.disabled && typeof requestBtn.focus === 'function') {
      requestBtn.focus();
    } else if (binding.earnBtn && typeof binding.earnBtn.focus === 'function') {
      binding.earnBtn.focus();
    }
  } else if (focusWasOnEarn && binding.earnBtn && typeof binding.earnBtn.focus === 'function') {
    binding.earnBtn.focus();
  } else if (focusWasOnCancel && binding.cancelBtn && typeof binding.cancelBtn.focus === 'function') {
    binding.cancelBtn.focus();
  }

  return resolved;
}

/**
 * Updates an existing taxi sheet card in-place without rebuilding DOM nodes,
 * preserving primary button position and focus across balance/preflight updates.
 */
export function updateTaxiSheet(card, options = {}) {
  if (!card || typeof card !== 'object') return false;
  const binding = TAXI_SHEET_BINDINGS.get(card);
  if (!binding) return false;
  applyTaxiSheetUpdate(binding, options);
  return true;
}

/**
 * Builds the taxi dispatch & status sheet element using pure DOM APIs.
 * Pass `reuseCard` to update an existing sheet in-place while preserving button position and focus.
 */
export function buildTaxiSheet(doc, {
  quote = null,
  state = null,
  balance = null,
  serviceAvailable = true,
  preflight = null,
  reuseCard = null,
  t,
  formatCoins = defaultFormatCoins,
  onRequest,
  onCancel,
  onOpenDelivery,
  onWalkToPickup,
} = {}) {
  const docRefreshState = getDocRefreshState(doc);
  if (docRefreshState && !docRefreshState.inFlight) {
    resetDocRefreshState(docRefreshState);
  }
  if (reuseCard && TAXI_SHEET_BINDINGS.has(reuseCard)) {
    updateTaxiSheet(reuseCard, {
      quote,
      state,
      balance,
      serviceAvailable,
      preflight,
      t,
      formatCoins,
      onRequest,
      onCancel,
      onOpenDelivery,
      onWalkToPickup,
    });
    return reuseCard;
  }

  const card = createEl(doc, 'section', 'v7-mobility-card v7-mobility-taxi');
  const head = createEl(doc, 'header', 'v7-mobility-head');
  const icon = createVehicleIcon(doc, 'taxi');
  const title = createEl(doc, 'h3', 'v7-mobility-title', '');
  const statusPill = createEl(doc, 'span', 'v7-mobility-pill', '');
  head.append(icon, title, statusPill);
  card.append(head);

  const meta = createEl(doc, 'div', 'v7-mobility-meta');
  card.append(meta);

  const actions = createEl(doc, 'div', 'v7-mobility-actions');
  const requestBtn = createEl(doc, 'button', 'v7-mobility-primary', '');
  requestBtn.type = 'button';
  actions.append(requestBtn);
  card.append(actions);

  const binding = {
    doc,
    card,
    title,
    statusPill,
    meta,
    actions,
    requestBtn,
    billingEl: null,
    hintEl: null,
    dropoffEl: null,
    progressEl: null,
    statusLineEl: null,
    walkPickupBtn: null,
    earnBtn: null,
    cancelBtn: null,
  };
  TAXI_SHEET_BINDINGS.set(card, binding);

  applyTaxiSheetUpdate(binding, {
    quote,
    state,
    balance,
    serviceAvailable,
    preflight,
    t,
    formatCoins,
    onRequest,
    onCancel,
    onOpenDelivery,
    onWalkToPickup,
  });

  return card;
}
