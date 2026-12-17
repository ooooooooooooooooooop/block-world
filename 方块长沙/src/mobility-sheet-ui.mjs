import { localizedText } from './i18n.mjs';

const ACTIVE_TAXI_STATUSES = new Set(['dispatching', 'arriving', 'boarding', 'riding']);
const CANCELLABLE_TAXI_STATUSES = new Set(['dispatching', 'arriving', 'boarding']);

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

/**
 * Builds the shared-ride & dealership pickup sheet element using pure DOM APIs.
 */
export function buildSharedRideSheet(doc, {
  candidate = null,
  nearShop = false,
  selected,
  t,
  formatCoins = defaultFormatCoins,
  onRide,
  onDealerPickup,
} = {}) {
  const hasVehicle = Boolean(candidate?.vehicleKind);
  const card = createEl(doc, 'section', 'v7-mobility-card v7-mobility-shared');
  card.dataset.sheet = 'shared-ride';

  const head = createEl(doc, 'header', 'v7-mobility-head');
  const icon = createVehicleIcon(doc, hasVehicle ? candidate.vehicleKind : 'none');
  const titleText = hasVehicle
    ? translateExisting(candidate.label ?? candidate.name ?? '停放的车辆', t)
    : tr('附近暂无可用车辆', 'No nearby vehicle', t);
  const title = createEl(doc, 'h3', 'v7-mobility-title', titleText);
  const statusPill = createEl(
    doc,
    'span',
    'v7-mobility-pill',
    hasVehicle ? tr('可骑', 'Ready', t) : tr('无车', 'Empty', t)
  );
  statusPill.dataset.status = hasVehicle ? 'ready' : 'empty';
  head.append(icon, title, statusPill);
  card.append(head);

  const meta = createEl(doc, 'div', 'v7-mobility-meta');
  if (hasVehicle) {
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
    const billingText = billingSource
      ? describeBilling(billingSource, t)
      : candidate.shared === false
        ? tr('自有车辆 · 免费骑行', 'Owned · Free ride', t)
        : Number.isFinite(candidate.hourlyRate)
          ? `${formatCoins(candidate.hourlyRate)}/${tr('小时', 'hr', t)}`
          : tr('按平台计费规则结算', 'Standard shared rate', t);
    meta.append(createEl(doc, 'p', 'v7-mobility-billing v7-mobility-num', billingText));
  } else {
    meta.append(createEl(
      doc,
      'p',
      'v7-mobility-hint',
      translateExisting('走近停放点或已停放的车辆再扫码。', t)
    ));
  }
  card.append(meta);

  const actions = createEl(doc, 'div', 'v7-mobility-actions');
  const primaryBtn = createEl(
    doc,
    'button',
    'v7-mobility-primary',
    hasVehicle
      ? tr('扫码骑走', 'Scan & Ride', t)
      : translateExisting('走近停放点或已停放的车辆再扫码。', t)
  );
  primaryBtn.type = 'button';
  primaryBtn.dataset.mobilityAction = 'ride';
  primaryBtn.disabled = !hasVehicle;
  if (typeof onRide === 'function') {
    primaryBtn.onclick = () => onRide(candidate);
  }
  actions.append(primaryBtn);

  if (nearShop && selected !== 'bike') {
    const dealerBtn = createEl(doc, 'button', 'v7-mobility-secondary', tr('车行提车', 'Dealership Pickup', t));
    dealerBtn.type = 'button';
    dealerBtn.dataset.mobilityAction = 'dealer-pickup';
    if (typeof onDealerPickup === 'function') {
      dealerBtn.onclick = () => onDealerPickup();
    }
    actions.append(dealerBtn);
  }

  card.append(actions);
  return card;
}

/**
 * Builds the taxi dispatch & status sheet element using pure DOM APIs.
 */
export function buildTaxiSheet(doc, {
  quote = null,
  state = null,
  t,
  formatCoins = defaultFormatCoins,
  onRequest,
  onCancel,
} = {}) {
  const status = state?.status ?? 'idle';
  const isActive = ACTIVE_TAXI_STATUSES.has(status);
  const canCancel = CANCELLABLE_TAXI_STATUSES.has(status) || Boolean(state?.cancellable);

  const card = createEl(doc, 'section', 'v7-mobility-card v7-mobility-taxi');
  card.dataset.sheet = 'taxi';

  const head = createEl(doc, 'header', 'v7-mobility-head');
  const icon = createVehicleIcon(doc, 'taxi');
  const titleText = translateExisting(state?.tierLabel ?? state?.vehicleName ?? '打车出行', t);
  const title = createEl(doc, 'h3', 'v7-mobility-title', titleText);
  const pillText = isActive ? tr('行程中', 'In Trip', t) : tr('可呼叫', 'Available', t);
  const statusPill = createEl(doc, 'span', 'v7-mobility-pill', pillText);
  statusPill.dataset.status = isActive ? 'active' : 'ready';
  head.append(icon, title, statusPill);
  card.append(head);

  const meta = createEl(doc, 'div', 'v7-mobility-meta');
  const billingLine = describeBilling(quote, t);
  if (billingLine) {
    meta.append(createEl(doc, 'p', 'v7-mobility-billing v7-mobility-num', billingLine));
  } else if (Number.isFinite(state?.fareYuan)) {
    meta.append(createEl(doc, 'p', 'v7-mobility-billing v7-mobility-num', formatCoins(state.fareYuan)));
  }

  if (state?.line) {
    const statusLine = createEl(doc, 'p', 'v7-mobility-status', translateExisting(state.line, t));
    statusLine.setAttribute('role', 'status');
    meta.append(statusLine);
  }
  card.append(meta);

  const actions = createEl(doc, 'div', 'v7-mobility-actions');
  const requestBtn = createEl(
    doc,
    'button',
    'v7-mobility-primary',
    isActive ? tr('行程进行中', 'Trip in Progress', t) : tr('立即呼叫', 'Request Ride', t)
  );
  requestBtn.type = 'button';
  requestBtn.dataset.mobilityAction = 'request';
  requestBtn.disabled = isActive || Boolean(state?.disabled);
  if (typeof onRequest === 'function') {
    requestBtn.onclick = () => onRequest();
  }
  actions.append(requestBtn);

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
