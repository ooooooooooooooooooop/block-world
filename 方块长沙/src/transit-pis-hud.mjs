import { localizedText } from './i18n.mjs';

const FALLBACK_LINE_COLOUR = '#64748b';
const DEFAULT_HEADWAY_S = 240;

const COPY = Object.freeze({
  tickerLabel: Object.freeze({ zh: '乘车到站提示条', en: 'Transit Arrival Bar' }),
  nextStop: Object.freeze({ zh: '下一站', en: 'Next' }),
  approaching: Object.freeze({ zh: '即将到达', en: 'Approaching' }),
  arrived: Object.freeze({ zh: '已到达', en: 'Arrived' }),
  transferPrefix: Object.freeze({ zh: '换乘', en: 'Transfer' }),
  progressLabel: Object.freeze({ zh: '到站进度', en: 'Arrival progress' }),
});

function resolveCopy(pair, t) {
  if (typeof t === 'function') {
    const out = t(pair);
    if (typeof out === 'string' && out.length > 0) return out;
  }
  return localizedText(pair);
}

function clamp(value, min, max) {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function sanitizeHexColour(colour) {
  if (typeof colour === 'string') {
    const trimmed = colour.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toUpperCase();
    if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
      const r = trimmed[1];
      const g = trimmed[2];
      const b = trimmed[3];
      return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
    }
  }
  return FALLBACK_LINE_COLOUR;
}

function nonEmptyText(value) {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : '';
}

function hasSummaryContent(summary) {
  if (!summary || typeof summary !== 'object') return false;
  if (summary.visible === false || summary.active === false || summary.riding === false) {
    return false;
  }
  const ann = summary.announcement && typeof summary.announcement === 'object'
    ? summary.announcement
    : null;
  if (!ann) return false;
  const hasStop = Boolean(nonEmptyText(ann.nextStopName) || nonEmptyText(ann.currentStopName));
  const hasLine = Boolean(nonEmptyText(ann.lineId) || nonEmptyText(ann.lineName));
  return hasStop || hasLine;
}

function computeProgressPercent(summary, ann, firstArrival) {
  if (ann.phase === 'arrived') return 100;
  if (Number.isFinite(summary.progress)) {
    return Math.round(clamp(summary.progress, 0, 1) * 100);
  }
  if (firstArrival && Number.isFinite(firstArrival.etaS)) {
    const arrivals = Array.isArray(summary.arrivals) ? summary.arrivals : [];
    const inferredHeadway = arrivals.length >= 2 && Number.isFinite(arrivals[1]?.etaS)
      ? Math.max(30, arrivals[1].etaS - firstArrival.etaS)
      : (Number.isFinite(summary.headwayS) && summary.headwayS > 0 ? summary.headwayS : DEFAULT_HEADWAY_S);
    const ratio = clamp(1 - firstArrival.etaS / inferredHeadway, 0, 1);
    const pct = Math.round(ratio * 100);
    return ann.phase === 'approaching' ? Math.max(85, pct) : pct;
  }
  if (ann.phase === 'approaching') return 88;
  return 25;
}

function clearChildren(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

/**
 * Builds the in-ride transit PIS ticker bar anchored to the top viewport edge.
 * - Starts hidden; never auto-opens without an active transit summary.
 * - All text is written via `textContent`.
 * - Preserves `transit-pis` provenance tags (including `authored-local` dialect and `approx` ETA).
 */
export function buildPisTicker(doc, options = {}) {
  const { t = null } = options && typeof options === 'object' ? options : {};

  const el = doc.createElement('aside');
  el.className = 'v7-pis-ticker';
  el.setAttribute('role', 'status');
  el.setAttribute('aria-live', 'polite');
  el.setAttribute('aria-label', resolveCopy(COPY.tickerLabel, t));
  el.hidden = true;
  el.dataset.visible = 'false';
  el.dataset.phase = 'departing';
  el.dataset.overflow = 'false';
  el.dataset.reducedMotion = 'false';

  const lineBadge = doc.createElement('span');
  lineBadge.className = 'v7-pis-line-badge';
  el.appendChild(lineBadge);

  const track = doc.createElement('div');
  track.className = 'v7-pis-track';

  const marquee = doc.createElement('div');
  marquee.className = 'v7-pis-marquee';

  const phaseEl = doc.createElement('span');
  phaseEl.className = 'v7-pis-phase';

  const stationZhEl = doc.createElement('span');
  stationZhEl.className = 'v7-pis-station-zh';

  const stationEnEl = doc.createElement('span');
  stationEnEl.className = 'v7-pis-station-en';

  const dialectEl = doc.createElement('span');
  dialectEl.className = 'v7-pis-dialect';
  dialectEl.hidden = true;

  marquee.appendChild(phaseEl);
  marquee.appendChild(stationZhEl);
  marquee.appendChild(stationEnEl);
  marquee.appendChild(dialectEl);
  track.appendChild(marquee);
  el.appendChild(track);

  const transfersEl = doc.createElement('div');
  transfersEl.className = 'v7-pis-transfers';
  transfersEl.hidden = true;
  el.appendChild(transfersEl);

  const progressWrap = doc.createElement('div');
  progressWrap.className = 'v7-pis-progress';

  const etaEl = doc.createElement('span');
  etaEl.className = 'v7-pis-eta';

  const barEl = doc.createElement('div');
  barEl.className = 'v7-pis-progress-bar';
  barEl.setAttribute('role', 'progressbar');
  barEl.setAttribute('aria-label', resolveCopy(COPY.progressLabel, t));
  barEl.setAttribute('aria-valuemin', '0');
  barEl.setAttribute('aria-valuemax', '100');
  barEl.setAttribute('aria-valuenow', '0');

  const fillEl = doc.createElement('span');
  fillEl.className = 'v7-pis-progress-fill';
  barEl.appendChild(fillEl);

  progressWrap.appendChild(etaEl);
  progressWrap.appendChild(barEl);
  el.appendChild(progressWrap);

  function hide() {
    if (el.hidden && el.dataset.visible === 'false' && el.dataset.overflow === 'false') return;
    el.hidden = true;
    el.dataset.visible = 'false';
    el.dataset.overflow = 'false';
  }

  function update(summary) {
    if (!hasSummaryContent(summary)) {
      hide();
      return false;
    }

    const ann = summary.announcement;
    const isEn = typeof summary.locale === 'string' && summary.locale.toLowerCase().startsWith('en');
    const reducedMotion = Boolean(summary.reducedMotion);
    const phase = ann.phase === 'approaching' || ann.phase === 'arrived' ? ann.phase : 'departing';
    const lineColour = sanitizeHexColour(ann.lineColour ?? summary.board?.header?.accentColour);

    el.style.setProperty('--pis-line-colour', lineColour);
    el.dataset.visible = 'true';
    el.dataset.phase = phase;
    el.dataset.style = nonEmptyText(summary.style) || 'lcd-platform';
    el.dataset.reducedMotion = reducedMotion ? 'true' : 'false';
    el.dataset.transfersProvenance = nonEmptyText(ann.provenance?.transfers);
    el.hidden = false;

    const lineText = isEn
      ? (nonEmptyText(ann.lineNameEn) || nonEmptyText(ann.lineName) || nonEmptyText(ann.lineId))
      : (nonEmptyText(ann.lineName) || nonEmptyText(ann.lineNameEn) || nonEmptyText(ann.lineId));
    lineBadge.textContent = lineText;
    lineBadge.hidden = !lineText;

    const phaseCopy = phase === 'arrived'
      ? COPY.arrived
      : (phase === 'approaching' ? COPY.approaching : COPY.nextStop);
    phaseEl.textContent = resolveCopy(phaseCopy, t);

    const stopZh = phase === 'arrived'
      ? (nonEmptyText(ann.currentStopName) || nonEmptyText(ann.nextStopName))
      : (nonEmptyText(ann.nextStopName) || nonEmptyText(ann.currentStopName));
    const stopEn = phase === 'arrived'
      ? (nonEmptyText(ann.currentStopNameEn) || nonEmptyText(ann.nextStopNameEn) || stopZh)
      : (nonEmptyText(ann.nextStopNameEn) || nonEmptyText(ann.currentStopNameEn) || stopZh);

    stationZhEl.textContent = stopZh;
    stationEnEl.textContent = stopEn && stopEn !== stopZh ? stopEn : '';
    stationEnEl.hidden = !stationEnEl.textContent;

    const dialect = ann.dialect && typeof ann.dialect === 'object' ? ann.dialect : null;
    const dialectText = nonEmptyText(dialect?.text);
    if (dialectText) {
      const dialectLabel = nonEmptyText(dialect.label);
      const dialectProvenance = nonEmptyText(dialect.provenance) || nonEmptyText(ann.provenance?.dialect) || 'authored-local';
      dialectEl.textContent = dialectLabel ? `${dialectLabel} · ${dialectText}` : dialectText;
      dialectEl.dataset.provenance = dialectProvenance;
      dialectEl.dataset.label = dialectLabel;
      el.dataset.dialectProvenance = dialectProvenance;
      dialectEl.hidden = false;
    } else {
      dialectEl.textContent = '';
      dialectEl.dataset.provenance = '';
      dialectEl.dataset.label = '';
      el.dataset.dialectProvenance = '';
      dialectEl.hidden = true;
    }

    clearChildren(transfersEl);
    const transfers = Array.isArray(ann.transfers) ? ann.transfers : [];
    if (transfers.length > 0) {
      transfersEl.hidden = false;
      const prefix = doc.createElement('span');
      prefix.className = 'v7-pis-transfer-prefix';
      prefix.textContent = resolveCopy(COPY.transferPrefix, t);
      transfersEl.appendChild(prefix);

      for (const tr of transfers) {
        if (!tr || typeof tr !== 'object') continue;
        const badge = doc.createElement('span');
        badge.className = 'v7-pis-transfer-badge';
        const trLabel = isEn
          ? (nonEmptyText(tr.nameEn) || nonEmptyText(tr.name) || nonEmptyText(tr.ref) || nonEmptyText(tr.lineId))
          : (nonEmptyText(tr.name) || nonEmptyText(tr.ref) || nonEmptyText(tr.lineId));
        badge.textContent = trLabel;
        badge.dataset.lineId = nonEmptyText(tr.lineId);
        badge.dataset.colourSource = nonEmptyText(tr.colourSource) || 'fallback';
        badge.style.setProperty('--transfer-colour', sanitizeHexColour(tr.colour));
        transfersEl.appendChild(badge);
      }
    } else {
      transfersEl.hidden = true;
    }

    const arrivals = Array.isArray(summary.arrivals) ? summary.arrivals : [];
    const firstArrival = arrivals.find((item) => item && typeof item === 'object') ?? null;
    if (firstArrival) {
      const etaText = isEn
        ? (nonEmptyText(firstArrival.labelEn) || nonEmptyText(firstArrival.labelZh))
        : (nonEmptyText(firstArrival.labelZh) || nonEmptyText(firstArrival.labelEn));
      etaEl.textContent = etaText;
      etaEl.dataset.approx = firstArrival.approx === false ? 'false' : 'true';
      etaEl.dataset.provenance = nonEmptyText(firstArrival.provenance) || 'estimated';
      etaEl.hidden = !etaText;
    } else {
      etaEl.textContent = '';
      etaEl.dataset.approx = '';
      etaEl.dataset.provenance = '';
      etaEl.hidden = true;
    }

    const pct = computeProgressPercent(summary, ann, firstArrival);
    barEl.setAttribute('aria-valuenow', String(pct));
    fillEl.style.width = `${pct}%`;

    const srText = nonEmptyText(summary.screenReader)
      || (isEn ? nonEmptyText(summary.screenReaderEn) : nonEmptyText(summary.screenReaderZh))
      || `${lineText} ${phaseEl.textContent} ${stopZh}`.trim();
    el.setAttribute('aria-label', srText);

    const hasOverflow = !reducedMotion
      && Number.isFinite(track.clientWidth)
      && track.clientWidth > 0
      && Number.isFinite(track.scrollWidth)
      && track.scrollWidth > track.clientWidth + 1;
    el.dataset.overflow = hasOverflow ? 'true' : 'false';

    return true;
  }

  return {
    el,
    update,
    hide,
  };
}
