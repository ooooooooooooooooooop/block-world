import * as THREE from 'three';
import { loadMetroNetwork } from './metro-network.mjs';

export const PIS_STYLES = Object.freeze(['lcd-platform', 'led-strip', 'bus-eboard']);
export const ANNOUNCEMENT_PHASES = Object.freeze(['departing', 'approaching', 'arrived']);

const FALLBACK_LINE_COLOUR = '#64748b';
const DEFAULT_SCROLL_SPEED_PX = 48;
const DEFAULT_CYCLE_PERIOD_S = 4;
const BUS_PAGE_SIZE = 3;
const ARRIVING_SOON_THRESHOLD_S = 30;
const REALTIME_PROVENANCES = new Set(['measured', 'realtime', 'live-telemetry']);

const DICT = Object.freeze({
  zh: Object.freeze({
    boardTitleLcd: '长沙地铁站台导视',
    boardTitleLed: '车厢动态报站条',
    boardTitleBus: '长沙公交电子站牌',
    approachingAlert: '列车即将进站，请注意安全',
    departingMsg: '本次列车开往{terminus}，下一站{next}。',
    approachingMsg: '列车即将到达{station}站，请准备下车。',
    arrivedMsg: '列车已到达{station}站，请从车门下车。',
    terminusApproachingMsg: '列车即将到达终点站{station}，请带好随身物品。',
    terminusArrivedMsg: '本次列车已到达终点站{station}，请带好随身物品，全部乘客请下车。',
    transferHint: '可换乘{lines}。',
    approxPrefix: '约',
    arrivingSoon: '即将进站',
    busArrivingSoon: '即将到站',
    busNoArrival: '暂无到站信息',
    minutesUnit: '{n}分钟',
    stopsAwayUnit: '{n}站',
    directionBound: '开往{terminus}',
    lineFallback: '{ref}号线',
    pageIndicator: '第{page}/{total}页',
    srEmpty: '当前暂无导视信息。',
    srAlertPrefix: '提示：',
    srApproxNote: '（预计时间）',
    dialectDeparting: '各位乘客注意哒，下一站{next}，莫坐过站咯。',
    dialectTransfer: '要换乘{lines}的请提前准备咯。',
    dialectArrived: '{station}到哒，下车的乘客请走稳咯。',
    dialectTerminus: '终点站{station}到哒，请带好随身东西，慢走咯。',
  }),
  en: Object.freeze({
    boardTitleLcd: 'Changsha Metro Platform Display',
    boardTitleLed: 'In-Car Route LED Strip',
    boardTitleBus: 'Changsha Bus E-Board',
    approachingAlert: 'Train approaching. Please stand back.',
    departingMsg: 'This train is bound for {terminus}. Next station: {next}.',
    approachingMsg: 'Approaching {station}. Please prepare to alight.',
    arrivedMsg: 'We have arrived at {station}. Please mind the gap.',
    terminusApproachingMsg: 'Approaching the terminus, {station}. Please take all your belongings.',
    terminusArrivedMsg: 'This train has reached its terminus, {station}. Please take all your belongings.',
    transferHint: 'Transfer to {lines}.',
    approxPrefix: '~',
    arrivingSoon: 'Arriving',
    busArrivingSoon: 'Arriving',
    busNoArrival: 'No arrival info',
    minutesUnit: '{n} min',
    stopsAwayUnit: '{n} stops',
    directionBound: 'To {terminus}',
    lineFallback: 'Line {ref}',
    pageIndicator: 'Page {page}/{total}',
    srEmpty: 'No transit display information available.',
    srAlertPrefix: 'Alert: ',
    srApproxNote: ' (estimated)',
    dialectDeparting: 'Changsha dialect announcement (authored-local): next stop {next}.',
    dialectTransfer: 'Transfer available to {lines}.',
    dialectArrived: 'Arrived at {station}.',
    dialectTerminus: 'Terminus {station} reached. Please take all belongings.',
  }),
});

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeLocale(locale) {
  if (typeof locale !== 'string') return 'zh';
  const low = locale.trim().toLowerCase();
  if (low.startsWith('en')) return 'en';
  return 'zh';
}

function formatTemplate(template, params) {
  if (!params || typeof params !== 'object') return template;
  return template.replace(/\{(\w+)\}/g, (_, k) => {
    const val = params[k];
    return val === undefined || val === null ? '' : String(val);
  });
}

export function localize(key, locale = 'zh', params = null) {
  if (typeof key !== 'string' || !key) return '';
  const lang = normalizeLocale(locale);
  const table = DICT[lang] ?? DICT.zh;
  const raw = Object.hasOwn(table, key)
    ? table[key]
    : (Object.hasOwn(DICT.zh, key) ? DICT.zh[key] : key);
  return formatTemplate(raw, params);
}

function normalizeHexColour(colour) {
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
  if (typeof colour === 'number' && Number.isFinite(colour)) {
    const hex = (Math.max(0, Math.min(0xffffff, Math.round(colour))) >>> 0)
      .toString(16)
      .padStart(6, '0');
    return `#${hex.toUpperCase()}`;
  }
  return null;
}

function relativeLuminance(hex) {
  const clean = normalizeHexColour(hex) ?? FALLBACK_LINE_COLOUR;
  const r = Number.parseInt(clean.slice(1, 3), 16) / 255;
  const g = Number.parseInt(clean.slice(3, 5), 16) / 255;
  const b = Number.parseInt(clean.slice(5, 7), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastTextFor(hex) {
  return relativeLuminance(hex) > 0.62 ? '#0B1220' : '#FFFFFF';
}

function resolveNetwork(rawNetwork) {
  if (!isPlainObject(rawNetwork)) return null;
  if (rawNetwork.stationGraph && Array.isArray(rawNetwork.lines) && Array.isArray(rawNetwork.stops)) {
    return rawNetwork;
  }
  if (Array.isArray(rawNetwork.lines) && Array.isArray(rawNetwork.stops)) {
    try {
      return loadMetroNetwork(rawNetwork);
    } catch {
      return null;
    }
  }
  return null;
}

function findLine(network, lineId) {
  if (!network || !Array.isArray(network.lines) || network.lines.length === 0) return null;
  if (typeof lineId === 'string' && lineId) {
    const exact = network.lines.find((l) => l.id === lineId || l.ref === lineId);
    if (exact) return exact;
  }
  return network.lines[0];
}

function findDirection(line, direction) {
  if (!line || !Array.isArray(line.directions) || line.directions.length === 0) return null;
  if (isPlainObject(direction)) {
    if (typeof direction.id === 'string') {
      const byId = line.directions.find((d) => d.id === direction.id);
      if (byId) return byId;
    }
    if (Array.isArray(direction.stopIds)) return direction;
  }
  if (typeof direction === 'number' && Number.isInteger(direction)) {
    if (direction >= 0 && direction < line.directions.length) return line.directions[direction];
  }
  if (typeof direction === 'string' && direction) {
    const exact = line.directions.find((d) => d.id === direction || d.name === direction || d.to === direction);
    if (exact) return exact;
    const low = direction.toLowerCase();
    if (low === 'fwd' || low === 'forward') {
      const fwd = line.directions.find((d) => typeof d.id === 'string' && d.id.toLowerCase().includes('fwd'));
      if (fwd) return fwd;
    }
    if (low === 'rev' || low === 'reverse') {
      const rev = line.directions.find((d) => typeof d.id === 'string' && d.id.toLowerCase().includes('rev'));
      if (rev) return rev;
      if (line.directions.length > 1) return line.directions[1];
    }
  }
  return line.directions[0];
}

function formatLineLabelZh(line) {
  if (typeof line?.ref === 'string' && line.ref.trim()) return `${line.ref.trim()}号线`;
  if (typeof line?.name === 'string' && line.name.trim()) return line.name.trim();
  return String(line?.id ?? '');
}

function formatLineLabelEn(line) {
  if (typeof line?.nameEn === 'string' && line.nameEn.trim()) return line.nameEn.trim();
  if (typeof line?.ref === 'string' && line.ref.trim()) return `Line ${line.ref.trim()}`;
  return String(line?.id ?? '');
}

function escapeXml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function resolveStopRecord(network, stopId) {
  if (!network || typeof stopId !== 'string' || !stopId) return null;
  const direct = network.stops.find((s) => s.id === stopId);
  if (direct) return direct;
  const node = network.stationGraph?.nodes?.[stopId];
  if (node) {
    return {
      id: node.stopIds?.[0] ?? stopId,
      stationId: node.id,
      name: node.name,
      nameEn: node.nameEn || node.name,
    };
  }
  return null;
}

function resolveTransfersForStop(network, stopId, currentLineId) {
  if (!network || !stopId) return [];
  const graph = network.stationGraph;
  if (!graph || !graph.nodes) return [];
  const stationId = Object.hasOwn(graph.nodes, stopId)
    ? stopId
    : graph.stopToStation?.[stopId];
  if (!stationId) return [];
  const node = graph.nodes[stationId];
  if (!node || !node.isTransfer || !Array.isArray(node.lineIds)) return [];

  const transfers = [];
  for (const lid of node.lineIds) {
    if (lid === currentLineId) continue;
    const lineObj = network.lines.find((l) => l.id === lid);
    const colour = normalizeHexColour(lineObj?.colour);
    transfers.push({
      lineId: lid,
      ref: lineObj?.ref ?? lid,
      name: formatLineLabelZh(lineObj ?? { id: lid }),
      nameEn: formatLineLabelEn(lineObj ?? { id: lid }),
      colour: colour ?? FALLBACK_LINE_COLOUR,
      colourSource: colour ? 'data' : 'fallback',
    });
  }
  return transfers;
}

export function buildAnnouncement(input = {}) {
  const opts = isPlainObject(input) ? input : {};
  const network = resolveNetwork(opts.network);
  const locale = normalizeLocale(opts.locale);
  const phase = ANNOUNCEMENT_PHASES.includes(opts.phase) ? opts.phase : 'departing';
  const useDialect = opts.changshaDialect === true;

  const line = findLine(network, opts.lineId);
  const dir = findDirection(line, opts.direction);
  const stopIds = Array.isArray(dir?.stopIds) ? dir.stopIds : [];

  let stopIndex = -1;
  if (typeof opts.currentStopId === 'string' && opts.currentStopId && stopIds.length > 0) {
    stopIndex = stopIds.indexOf(opts.currentStopId);
    if (stopIndex < 0 && network?.stationGraph) {
      const targetStation = network.stationGraph.nodes?.[opts.currentStopId]
        ? opts.currentStopId
        : network.stationGraph.stopToStation?.[opts.currentStopId];
      if (targetStation) {
        stopIndex = stopIds.findIndex(
          (sid) => network.stationGraph.stopToStation?.[sid] === targetStation,
        );
      }
    }
  }
  if (stopIndex < 0 && stopIds.length > 0) {
    stopIndex = 0;
  }

  const resolvedCurId = stopIndex >= 0 ? stopIds[stopIndex] : (typeof opts.currentStopId === 'string' ? opts.currentStopId : null);
  const isTerminus = stopIds.length > 0 && stopIndex === stopIds.length - 1;
  const nextIndex = !isTerminus && stopIndex >= 0 && stopIndex + 1 < stopIds.length ? stopIndex + 1 : -1;
  const resolvedNextId = nextIndex >= 0 ? stopIds[nextIndex] : null;
  const terminusStopId = stopIds.length > 0 ? stopIds[stopIds.length - 1] : null;

  const curStop = resolveStopRecord(network, resolvedCurId);
  const nextStop = resolveStopRecord(network, resolvedNextId);
  const terminusStop = resolveStopRecord(network, terminusStopId);

  const curName = curStop?.name ?? '';
  const curNameEn = curStop?.nameEn ?? curName;
  const nextName = nextStop?.name ?? curName;
  const nextNameEn = nextStop?.nameEn ?? nextName;
  const terminusName = terminusStop?.name ?? (typeof dir?.to === 'string' ? dir.to : curName);
  const terminusNameEn = terminusStop?.nameEn ?? terminusName;

  const nextIsTerminus = nextIndex >= 0 && nextIndex === stopIds.length - 1;
  const announceTargetStopId = phase === 'arrived'
    ? resolvedCurId
    : (resolvedNextId ?? resolvedCurId);
  const announceTargetName = phase === 'arrived' ? curName : nextName;
  const announceTargetNameEn = phase === 'arrived' ? curNameEn : nextNameEn;
  const announceTargetIsTerminus = phase === 'arrived'
    ? isTerminus
    : (isTerminus || nextIsTerminus);

  const transfers = resolveTransfersForStop(network, announceTargetStopId, line?.id ?? null);
  const transferNamesZh = transfers.map((t) => t.name).join('、');
  const transferNamesEn = transfers.map((t) => t.nameEn).join(', ');

  let zh = '';
  let en = '';

  if (phase === 'arrived') {
    if (isTerminus) {
      zh = localize('terminusArrivedMsg', 'zh', { station: curName });
      en = localize('terminusArrivedMsg', 'en', { station: curNameEn });
    } else {
      zh = localize('arrivedMsg', 'zh', { station: curName });
      en = localize('arrivedMsg', 'en', { station: curNameEn });
    }
  } else if (phase === 'approaching') {
    if (announceTargetIsTerminus) {
      zh = localize('terminusApproachingMsg', 'zh', { station: announceTargetName });
      en = localize('terminusApproachingMsg', 'en', { station: announceTargetNameEn });
    } else {
      zh = localize('approachingMsg', 'zh', { station: announceTargetName });
      en = localize('approachingMsg', 'en', { station: announceTargetNameEn });
    }
  } else {
    if (isTerminus) {
      zh = localize('terminusArrivedMsg', 'zh', { station: curName });
      en = localize('terminusArrivedMsg', 'en', { station: curNameEn });
    } else {
      zh = localize('departingMsg', 'zh', { terminus: terminusName, next: nextName });
      en = localize('departingMsg', 'en', { terminus: terminusNameEn, next: nextNameEn });
    }
  }

  if (transfers.length > 0) {
    zh += localize('transferHint', 'zh', { lines: transferNamesZh });
    en += ` ${localize('transferHint', 'en', { lines: transferNamesEn })}`;
  }

  let dialectObj;
  if (useDialect) {
    let dialectText = '';
    if (announceTargetIsTerminus && (phase === 'arrived' || phase === 'approaching' || isTerminus)) {
      dialectText = localize('dialectTerminus', 'zh', { station: announceTargetName });
    } else if (phase === 'arrived') {
      dialectText = localize('dialectArrived', 'zh', { station: curName });
    } else {
      dialectText = localize('dialectDeparting', 'zh', { next: nextName });
    }
    if (transfers.length > 0) {
      dialectText += localize('dialectTransfer', 'zh', { lines: transferNamesZh });
    }
    dialectObj = {
      text: dialectText,
      provenance: 'authored-local',
      label: '长沙话',
    };
  }

  const zhTag = `<s lang="zh-CN">${escapeXml(zh)}</s>`;
  const enTag = `<s lang="en-US">${escapeXml(en)}</s>`;
  const primaryPair = locale === 'en'
    ? `${enTag}<break time="400ms"/>${zhTag}`
    : `${zhTag}<break time="400ms"/>${enTag}`;
  const dialectTag = dialectObj
    ? `<break time="300ms"/><s lang="zh-CN-changsha" data-provenance="authored-local">${escapeXml(dialectObj.text)}</s>`
    : '';
  const ssmlLike = `<speak>${primaryPair}${dialectTag}</speak>`;

  const rawColour = normalizeHexColour(line?.colour);
  const result = {
    zh,
    en,
    doorSide: null,
    transfers,
    isTerminus,
    ssmlLike,
    phase,
    locale,
    lineId: line?.id ?? null,
    lineName: line?.name ?? '',
    lineNameEn: line?.nameEn ?? '',
    lineColour: rawColour ?? FALLBACK_LINE_COLOUR,
    lineColourSource: rawColour ? 'data' : 'fallback',
    currentStopId: resolvedCurId,
    currentStopName: curName,
    currentStopNameEn: curNameEn,
    nextStopId: resolvedNextId,
    nextStopName: nextName,
    nextStopNameEn: nextNameEn,
    terminusName,
    terminusNameEn,
    provenance: {
      doorSide: 'unmapped',
      transfers: network ? 'osm-derived' : 'unavailable',
      ...(dialectObj ? { dialect: 'authored-local' } : {}),
    },
  };

  if (dialectObj) {
    result.dialect = dialectObj;
  }

  return result;
}

export function computeNextArrivals(input = {}) {
  const opts = isPlainObject(input) ? input : {};
  const headwayS = opts.headwayS;
  if (typeof headwayS !== 'number' || !Number.isFinite(headwayS) || headwayS <= 0) {
    return [];
  }
  const offsetS = typeof opts.offsetS === 'number' && Number.isFinite(opts.offsetS) ? opts.offsetS : 0;
  const nowS = typeof opts.nowS === 'number' && Number.isFinite(opts.nowS) ? opts.nowS : 0;
  const rawCount = opts.count === undefined ? 2 : opts.count;
  const count = typeof rawCount === 'number' && Number.isFinite(rawCount)
    ? Math.max(0, Math.min(20, Math.floor(rawCount)))
    : 0;
  if (count === 0) return [];

  const provenance = typeof opts.provenance === 'string' && opts.provenance.trim()
    ? opts.provenance.trim()
    : 'estimated';
  const approx = !REALTIME_PROVENANCES.has(provenance);

  const delta = nowS - offsetS;
  const mod = ((delta % headwayS) + headwayS) % headwayS;
  const firstWaitS = mod === 0 ? 0 : headwayS - mod;

  const list = [];
  for (let i = 0; i < count; i++) {
    const etaS = Math.round((firstWaitS + i * headwayS) * 1000) / 1000;
    const arrivingSoon = etaS <= ARRIVING_SOON_THRESHOLD_S;
    const etaMin = arrivingSoon ? 0 : Math.max(1, Math.ceil(etaS / 60));
    const zhPrefix = approx ? localize('approxPrefix', 'zh') : '';
    const enPrefix = approx ? localize('approxPrefix', 'en') : '';
    const labelZh = arrivingSoon
      ? `${zhPrefix}${localize('arrivingSoon', 'zh')}`
      : `${zhPrefix}${localize('minutesUnit', 'zh', { n: etaMin })}`;
    const labelEn = arrivingSoon
      ? `${enPrefix}${localize('arrivingSoon', 'en')}`
      : `${enPrefix}${localize('minutesUnit', 'en', { n: etaMin })}`;

    list.push({
      index: i,
      etaS,
      etaMin,
      arrivingSoon,
      approx,
      provenance,
      labelZh,
      labelEn,
    });
  }
  return list;
}

function normalizeBoardLine(raw, idx) {
  if (!isPlainObject(raw)) {
    return {
      id: `line-${idx + 1}`,
      ref: String(idx + 1),
      routeId: null,
      name: '',
      nameEn: '',
      colour: FALLBACK_LINE_COLOUR,
      colourSource: 'fallback',
      terminus: '',
      terminusEn: '',
      stopsAway: null,
      approx: true,
      provenance: 'estimated',
    };
  }
  const parsedColour = normalizeHexColour(raw.colour);
  const ref = typeof raw.ref === 'string' && raw.ref.trim()
    ? raw.ref.trim()
    : (typeof raw.lineRef === 'string' && raw.lineRef.trim() ? raw.lineRef.trim() : String(raw.id ?? idx + 1));
  const stopsAway = typeof raw.stopsAway === 'number' && Number.isFinite(raw.stopsAway) && raw.stopsAway >= 0
    ? Math.round(raw.stopsAway)
    : null;
  const provenance = typeof raw.provenance === 'string' && raw.provenance.trim()
    ? raw.provenance.trim()
    : (typeof raw.headway?.source === 'string' ? raw.headway.source : 'estimated');
  const approx = typeof raw.approx === 'boolean'
    ? raw.approx
    : !REALTIME_PROVENANCES.has(provenance);

  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : `line-${idx + 1}`,
    ref,
    routeId: typeof raw.routeId === 'string' && raw.routeId.trim() ? raw.routeId.trim() : null,
    name: typeof raw.name === 'string' ? raw.name : ref,
    nameEn: typeof raw.nameEn === 'string' ? raw.nameEn : ref,
    colour: parsedColour ?? FALLBACK_LINE_COLOUR,
    colourSource: parsedColour ? 'data' : 'fallback',
    terminus: typeof raw.terminus === 'string' ? raw.terminus : (typeof raw.to === 'string' ? raw.to : ''),
    terminusEn: typeof raw.terminusEn === 'string' ? raw.terminusEn : (typeof raw.toEn === 'string' ? raw.toEn : (typeof raw.to === 'string' ? raw.to : '')),
    stopsAway,
    approx,
    provenance,
    headwayS: typeof raw.headwayS === 'number' && Number.isFinite(raw.headwayS) && raw.headwayS > 0 ? raw.headwayS : null,
    offsetS: typeof raw.offsetS === 'number' && Number.isFinite(raw.offsetS) ? raw.offsetS : 0,
  };
}

export function layoutPisBoard(input = {}) {
  const opts = isPlainObject(input) ? input : {};
  const style = PIS_STYLES.includes(opts.style) ? opts.style : 'lcd-platform';
  const locale = normalizeLocale(opts.locale);
  const nowS = typeof opts.nowS === 'number' && Number.isFinite(opts.nowS) ? opts.nowS : 0;
  const reducedMotion = Boolean(opts.reducedMotion);
  const cyclePeriodS = typeof opts.cyclePeriodS === 'number' && Number.isFinite(opts.cyclePeriodS) && opts.cyclePeriodS > 0
    ? opts.cyclePeriodS
    : DEFAULT_CYCLE_PERIOD_S;

  const safeLines = Array.isArray(opts.lines) ? opts.lines.map(normalizeBoardLine) : [];
  const safeArrivals = Array.isArray(opts.arrivals) ? opts.arrivals.filter(isPlainObject) : [];

  const secondaryLocale = locale === 'zh' ? 'en' : 'zh';
  const cycleTick = Math.floor(Math.max(0, nowS) / cyclePeriodS);
  const activeLang = reducedMotion ? locale : (cycleTick % 2 === 0 ? locale : secondaryLocale);

  const approaching = opts.approaching !== undefined
    ? Boolean(opts.approaching)
    : safeArrivals.some((a) => Boolean(a.arrivingSoon));

  const titleKey = style === 'led-strip'
    ? 'boardTitleLed'
    : (style === 'bus-eboard' ? 'boardTitleBus' : 'boardTitleLcd');
  const stationZh = typeof opts.stationName === 'string' && opts.stationName.trim()
    ? opts.stationName.trim()
    : localize(titleKey, 'zh');
  const stationEn = typeof opts.stationNameEn === 'string' && opts.stationNameEn.trim()
    ? opts.stationNameEn.trim()
    : localize(titleKey, 'en');

  const header = {
    titleZh: stationZh,
    titleEn: stationEn,
    activeTitle: activeLang === 'en' ? stationEn : stationZh,
    accentColour: safeLines[0]?.colour ?? FALLBACK_LINE_COLOUR,
    accentColourSource: safeLines[0]?.colourSource ?? 'fallback',
  };

  let alertRow = null;
  if (approaching) {
    const alertZh = localize('approachingAlert', 'zh');
    const alertEn = localize('approachingAlert', 'en');
    const blink = !reducedMotion;
    const visible = reducedMotion ? true : (Math.floor(Math.max(0, nowS) * 2) % 2 === 0);
    alertRow = {
      id: 'alert:approaching',
      kind: 'alert',
      lineId: safeLines[0]?.id ?? null,
      lineRef: safeLines[0]?.ref ?? '',
      colour: '#F59E0B',
      colourSource: 'ui-alert',
      textZh: alertZh,
      textEn: alertEn,
      activeText: activeLang === 'en' ? alertEn : alertZh,
      blink,
      visible,
      approx: false,
      cells: [
        { col: 'badge', text: '!' },
        { col: 'message', text: activeLang === 'en' ? alertEn : alertZh },
      ],
    };
  }

  const rows = [];
  let columns = [];
  let pagination = null;

  if (style === 'bus-eboard') {
    columns = ['line', 'destination', 'status'];
    const pageSize = typeof opts.pageSize === 'number' && Number.isFinite(opts.pageSize) && opts.pageSize >= 1
      ? Math.floor(opts.pageSize)
      : BUS_PAGE_SIZE;
    const totalPages = Math.max(1, Math.ceil(safeLines.length / pageSize));
    const pageIndex = totalPages > 1
      ? (((Math.floor(Math.max(0, nowS) / cyclePeriodS)) % totalPages) + totalPages) % totalPages
      : 0;
    const start = pageIndex * pageSize;
    const pageSlice = safeLines.slice(start, start + pageSize);
    pagination = { pageIndex, totalPages, pageSize, totalItems: safeLines.length };

    pageSlice.forEach((line) => {
      const lineId = typeof line.id === 'string' && line.id.trim() ? line.id.trim() : null;
      const lineRef = typeof line.ref === 'string' && line.ref.trim() ? line.ref.trim() : null;
      const lineRouteId = typeof line.routeId === 'string' && line.routeId.trim() ? line.routeId.trim() : null;
      const arrival = safeArrivals.find((a) => {
        const aLineId = typeof a.lineId === 'string' && a.lineId.trim() ? a.lineId.trim() : null;
        const aLineRef = typeof a.lineRef === 'string' && a.lineRef.trim() ? a.lineRef.trim() : null;
        const aRouteId = typeof a.routeId === 'string' && a.routeId.trim() ? a.routeId.trim() : null;
        if (!aLineId && !aLineRef && !aRouteId) return false;
        if (aLineId && aLineId !== lineId) return false;
        if (aRouteId && aRouteId !== lineRouteId && aRouteId !== lineId) return false;
        if (aLineRef && aLineRef !== lineRef) return false;
        return true;
      }) ?? null;
      const stopsAway = typeof arrival?.stopsAway === 'number' && Number.isFinite(arrival.stopsAway)
        ? Math.max(0, Math.round(arrival.stopsAway))
        : line.stopsAway;
      const isArriving = Boolean(arrival?.arrivingSoon) || (stopsAway !== null && stopsAway <= 1);
      const isApprox = typeof arrival?.approx === 'boolean' ? arrival.approx : line.approx;

      let statusZh = '';
      let statusEn = '';
      if (isArriving) {
        statusZh = localize('busArrivingSoon', 'zh');
        statusEn = localize('busArrivingSoon', 'en');
      } else if (stopsAway !== null) {
        const preZh = isApprox ? localize('approxPrefix', 'zh') : '';
        const preEn = isApprox ? localize('approxPrefix', 'en') : '';
        statusZh = `${preZh}${localize('stopsAwayUnit', 'zh', { n: stopsAway })}`;
        statusEn = `${preEn}${localize('stopsAwayUnit', 'en', { n: stopsAway })}`;
      } else if (arrival?.labelZh) {
        statusZh = String(arrival.labelZh);
        statusEn = String(arrival.labelEn ?? arrival.labelZh);
      } else {
        statusZh = localize('busNoArrival', 'zh');
        statusEn = localize('busNoArrival', 'en');
      }

      const destZh = line.terminus ? localize('directionBound', 'zh', { terminus: line.terminus }) : line.name;
      const destEn = line.terminusEn ? localize('directionBound', 'en', { terminus: line.terminusEn }) : line.nameEn;
      const textZh = `${line.ref} ${destZh} ${statusZh}`.trim();
      const textEn = `${line.ref} ${destEn} ${statusEn}`.trim();

      rows.push({
        id: `bus:${line.id}`,
        kind: 'bus-line',
        lineId: line.id,
        lineRef: line.ref,
        colour: line.colour,
        colourSource: line.colourSource,
        textZh,
        textEn,
        activeText: activeLang === 'en' ? textEn : textZh,
        statusZh,
        statusEn,
        stopsAway,
        approx: isApprox,
        blink: false,
        visible: true,
        cells: [
          { col: 'line', text: line.ref, colour: line.colour },
          { col: 'destination', text: activeLang === 'en' ? destEn : destZh },
          { col: 'status', text: activeLang === 'en' ? statusEn : statusZh },
        ],
      });
    });
  } else if (style === 'led-strip') {
    columns = ['line', 'marquee'];
    const primaryLine = safeLines[0] ?? normalizeBoardLine(null, 0);
    const nextArrival = safeArrivals[0] ?? null;
    const destZh = primaryLine.terminus ? localize('directionBound', 'zh', { terminus: primaryLine.terminus }) : primaryLine.name;
    const destEn = primaryLine.terminusEn ? localize('directionBound', 'en', { terminus: primaryLine.terminusEn }) : primaryLine.nameEn;
    const etaZh = nextArrival?.labelZh ?? '';
    const etaEn = nextArrival?.labelEn ?? '';
    const textZh = [primaryLine.name || primaryLine.ref, destZh, etaZh].filter(Boolean).join(' · ');
    const textEn = [primaryLine.nameEn || primaryLine.ref, destEn, etaEn].filter(Boolean).join(' · ');

    rows.push({
      id: `led:${primaryLine.id}`,
      kind: 'led-marquee',
      lineId: primaryLine.id,
      lineRef: primaryLine.ref,
      colour: primaryLine.colour,
      colourSource: primaryLine.colourSource,
      textZh,
      textEn,
      activeText: activeLang === 'en' ? textEn : textZh,
      approx: Boolean(nextArrival?.approx ?? primaryLine.approx),
      blink: false,
      visible: true,
      cells: [
        { col: 'line', text: primaryLine.ref, colour: primaryLine.colour },
        { col: 'marquee', text: activeLang === 'en' ? textEn : textZh },
      ],
    });
  } else {
    // lcd-platform
    columns = ['line', 'destination', 'eta'];
    const rowCount = Math.max(safeLines.length, safeArrivals.length);
    for (let i = 0; i < rowCount; i++) {
      const arrival = safeArrivals[i] ?? null;
      const matchedLine = (arrival?.lineId ? safeLines.find((l) => l.id === arrival.lineId) : null)
        ?? safeLines[i]
        ?? safeLines[0]
        ?? normalizeBoardLine(null, i);
      const etaZh = arrival?.labelZh ?? (matchedLine.approx ? `${localize('approxPrefix', 'zh')}--` : '--');
      const etaEn = arrival?.labelEn ?? (matchedLine.approx ? `${localize('approxPrefix', 'en')}--` : '--');
      const destZh = matchedLine.terminus
        ? localize('directionBound', 'zh', { terminus: matchedLine.terminus })
        : (matchedLine.name || matchedLine.ref);
      const destEn = matchedLine.terminusEn
        ? localize('directionBound', 'en', { terminus: matchedLine.terminusEn })
        : (matchedLine.nameEn || matchedLine.ref);
      const textZh = `${matchedLine.name || matchedLine.ref} ${destZh} ${etaZh}`.trim();
      const textEn = `${matchedLine.nameEn || matchedLine.ref} ${destEn} ${etaEn}`.trim();

      rows.push({
        id: `lcd:${matchedLine.id}:${i}`,
        kind: 'arrival',
        lineId: matchedLine.id,
        lineRef: matchedLine.ref,
        colour: matchedLine.colour,
        colourSource: matchedLine.colourSource,
        textZh,
        textEn,
        activeText: activeLang === 'en' ? textEn : textZh,
        etaZh,
        etaEn,
        approx: typeof arrival?.approx === 'boolean' ? arrival.approx : matchedLine.approx,
        blink: false,
        visible: true,
        cells: [
          { col: 'line', text: matchedLine.ref, colour: matchedLine.colour },
          { col: 'destination', text: activeLang === 'en' ? destEn : destZh },
          { col: 'eta', text: activeLang === 'en' ? etaEn : etaZh },
        ],
      });
    }
  }

  if (alertRow) {
    rows.push(alertRow);
  }

  return {
    style,
    locale,
    activeLang,
    reducedMotion,
    nowS,
    header,
    columns,
    rows,
    alertRow,
    pagination,
    lines: safeLines,
    provenance: {
      timetable: safeArrivals.some((a) => a.approx === false) ? 'mixed' : 'estimated',
      doorSide: 'unmapped',
    },
  };
}

export function rasterizeToDots(bitmap, options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const pitch = typeof opts.pitch === 'number' && Number.isFinite(opts.pitch) && opts.pitch >= 1
    ? Math.floor(opts.pitch)
    : 1;
  const threshold = typeof opts.threshold === 'number' && Number.isFinite(opts.threshold)
    ? Math.max(0, Math.min(1, opts.threshold))
    : 0.5;

  let srcWidth = 0;
  let srcHeight = 0;
  let sampleFn = null;

  if (Array.isArray(bitmap) && bitmap.length > 0 && Array.isArray(bitmap[0])) {
    srcHeight = bitmap.length;
    srcWidth = bitmap[0].length;
    sampleFn = (x, y) => {
      const row = bitmap[y];
      if (!Array.isArray(row) || x >= row.length) return 0;
      const v = row[x];
      if (typeof v === 'boolean') return v ? 1 : 0;
      if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
      return v > 1 ? Math.max(0, Math.min(1, v / 255)) : Math.max(0, Math.min(1, v));
    };
  } else if (isPlainObject(bitmap) && Number.isFinite(bitmap.width) && Number.isFinite(bitmap.height) && bitmap.data) {
    srcWidth = Math.max(0, Math.floor(bitmap.width));
    srcHeight = Math.max(0, Math.floor(bitmap.height));
    const data = bitmap.data;
    const isRgba = data.length >= srcWidth * srcHeight * 4;
    sampleFn = (x, y) => {
      if (isRgba) {
        const base = (y * srcWidth + x) * 4;
        const r = Number(data[base] ?? 0);
        const g = Number(data[base + 1] ?? 0);
        const b = Number(data[base + 2] ?? 0);
        const a = Number(data[base + 3] ?? 255) / 255;
        if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b) || !Number.isFinite(a)) return 0;
        const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        return Math.max(0, Math.min(1, lum * a));
      }
      const v = Number(data[y * srcWidth + x] ?? 0);
      if (!Number.isFinite(v)) return 0;
      return v > 1 ? Math.max(0, Math.min(1, v / 255)) : Math.max(0, Math.min(1, v));
    };
  }

  if (srcWidth <= 0 || srcHeight <= 0 || !sampleFn) {
    return { cols: 0, rows: 0, pitch, threshold, dots: [], matrix: [], activeCount: 0 };
  }

  const cols = Math.ceil(srcWidth / pitch);
  const rows = Math.ceil(srcHeight / pitch);
  const dots = [];
  const matrix = [];
  let activeCount = 0;

  for (let r = 0; r < rows; r++) {
    const matRow = [];
    const y0 = r * pitch;
    const y1 = Math.min(srcHeight, y0 + pitch);
    for (let c = 0; c < cols; c++) {
      const x0 = c * pitch;
      const x1 = Math.min(srcWidth, x0 + pitch);
      let sum = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          sum += sampleFn(xx, yy);
          n++;
        }
      }
      const intensity = n > 0 ? Math.round((sum / n) * 1000) / 1000 : 0;
      const on = intensity >= threshold;
      if (on) activeCount++;
      matRow.push(on);
      dots.push({
        col: c,
        row: r,
        x: x0,
        y: y0,
        on,
        intensity,
      });
    }
    matrix.push(matRow);
  }

  return { cols, rows, pitch, threshold, dots, matrix, activeCount };
}

function createHeadlessFallbackCanvas(width, height) {
  const ops = [];
  const ctx = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    font: '16px sans-serif',
    textBaseline: 'middle',
    textAlign: 'left',
    globalAlpha: 1,
    save() { ops.push({ op: 'save' }); },
    restore() { ops.push({ op: 'restore' }); },
    clearRect(x, y, w, h) {
      ops.length = 0;
      ops.push({ op: 'clearRect', x, y, w, h });
    },
    fillRect(x, y, w, h) { ops.push({ op: 'fillRect', x, y, w, h, fillStyle: this.fillStyle, alpha: this.globalAlpha }); },
    beginPath() { ops.push({ op: 'beginPath' }); },
    arc(x, y, r, s, e) { ops.push({ op: 'arc', x, y, r, s, e }); },
    fill() { ops.push({ op: 'fill', fillStyle: this.fillStyle, alpha: this.globalAlpha }); },
    fillText(text, x, y) { ops.push({ op: 'fillText', text: String(text), x, y, fillStyle: this.fillStyle, font: this.font }); },
    measureText(text) { return { width: String(text ?? '').length * 10 }; },
  };
  return {
    width,
    height,
    _ops: ops,
    getContext(kind) {
      return kind === '2d' ? ctx : null;
    },
  };
}

function drawDotWithGlow(ctx, cx, cy, radius, colour) {
  const prevAlpha = ctx.globalAlpha ?? 1;
  // Layer 1: outer halo
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = colour;
  if (typeof ctx.beginPath === 'function' && typeof ctx.arc === 'function' && typeof ctx.fill === 'function') {
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 2.1, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const haloSize = radius * 3.6;
    ctx.fillRect(cx - haloSize / 2, cy - haloSize / 2, haloSize, haloSize);
  }
  // Layer 2: bright core dot
  ctx.globalAlpha = 1;
  ctx.fillStyle = colour;
  if (typeof ctx.beginPath === 'function' && typeof ctx.arc === 'function' && typeof ctx.fill === 'function') {
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const coreSize = radius * 2;
    ctx.fillRect(cx - coreSize / 2, cy - coreSize / 2, coreSize, coreSize);
  }
  ctx.globalAlpha = prevAlpha;
}

export function createPisTexture(options = {}) {
  const opts = isPlainObject(options) ? options : {};
  const style = PIS_STYLES.includes(opts.style) ? opts.style : 'lcd-platform';
  const width = typeof opts.width === 'number' && Number.isFinite(opts.width) && opts.width > 0
    ? Math.floor(opts.width)
    : 512;
  const height = typeof opts.height === 'number' && Number.isFinite(opts.height) && opts.height > 0
    ? Math.floor(opts.height)
    : 128;
  const scrollSpeedPxPerSec = typeof opts.scrollSpeedPxPerSec === 'number' && Number.isFinite(opts.scrollSpeedPxPerSec)
    ? opts.scrollSpeedPxPerSec
    : DEFAULT_SCROLL_SPEED_PX;

  let canvas = typeof opts.createCanvas === 'function'
    ? opts.createCanvas(width, height)
    : createHeadlessFallbackCanvas(width, height);
  if (!canvas || typeof canvas.getContext !== 'function') {
    canvas = createHeadlessFallbackCanvas(width, height);
  }
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;

  let scrollOffset = 0;
  let disposed = false;

  function renderLedStrip(board, safeCtx) {
    safeCtx.fillStyle = '#070A0F';
    safeCtx.fillRect(0, 0, width, height);

    const primaryRow = board.rows?.find((r) => r.kind !== 'alert') ?? null;
    const alertRow = board.alertRow && board.alertRow.visible ? board.alertRow : null;
    const displayRow = alertRow ?? primaryRow;
    const ledColour = displayRow?.colour ?? board.header?.accentColour ?? '#FFB84D';
    const text = displayRow?.activeText ?? board.header?.activeTitle ?? '';

    // Decorative top & bottom LED dot matrix border with dual-layer glow
    const dotStep = Math.max(12, Math.floor(width / 32));
    const dotRadius = Math.max(2, Math.floor(height * 0.025));
    for (let x = dotStep / 2; x < width; x += dotStep) {
      drawDotWithGlow(safeCtx, x, dotRadius * 3, dotRadius, ledColour);
      drawDotWithGlow(safeCtx, x, height - dotRadius * 3, dotRadius, ledColour);
    }

    // Marquee text scrolled by scrollOffset; under reducedMotion draw statically inside visible bounds
    let drawX;
    if (board.reducedMotion) {
      drawX = Math.min(8, Math.max(0, width - 1));
    } else {
      const measured = typeof safeCtx.measureText === 'function'
        ? (safeCtx.measureText(text)?.width ?? text.length * 14)
        : text.length * 14;
      const span = Math.max(width, measured + width);
      const wrappedOffset = ((scrollOffset % span) + span) % span;
      drawX = width - wrappedOffset;
    }

    const prevAlpha = safeCtx.globalAlpha ?? 1;
    safeCtx.font = `bold ${Math.max(16, Math.floor(height * 0.36))}px monospace`;
    safeCtx.textBaseline = 'middle';
    safeCtx.textAlign = 'left';
    // Glow pass for LED text
    safeCtx.globalAlpha = 0.35;
    safeCtx.fillStyle = ledColour;
    safeCtx.fillText(text, drawX - 1, height / 2);
    safeCtx.fillText(text, drawX + 1, height / 2);
    // Core bright pass
    safeCtx.globalAlpha = 1;
    safeCtx.fillStyle = ledColour;
    safeCtx.fillText(text, drawX, height / 2);
    safeCtx.globalAlpha = prevAlpha;
  }

  function renderLcdBoard(board, safeCtx) {
    // High-contrast dark slate background
    safeCtx.fillStyle = '#0B1220';
    safeCtx.fillRect(0, 0, width, height);

    const headerH = Math.max(24, Math.floor(height * 0.24));
    const accent = board.header?.accentColour ?? FALLBACK_LINE_COLOUR;

    // Header bar with line-colour accent block
    safeCtx.fillStyle = '#141E30';
    safeCtx.fillRect(0, 0, width, headerH);
    safeCtx.fillStyle = accent;
    safeCtx.fillRect(0, 0, 10, headerH);

    safeCtx.fillStyle = '#FFFFFF';
    safeCtx.font = `bold ${Math.max(12, Math.floor(headerH * 0.56))}px sans-serif`;
    safeCtx.textBaseline = 'middle';
    safeCtx.textAlign = 'left';
    safeCtx.fillText(board.header?.activeTitle ?? '', 18, headerH / 2);

    const visibleRows = Array.isArray(board.rows) ? board.rows.filter((r) => r.visible !== false) : [];
    const bodyTop = headerH + 4;
    const bodyH = Math.max(1, height - bodyTop - 4);
    const rowCount = Math.max(1, visibleRows.length);
    const rowH = Math.max(16, Math.floor(bodyH / rowCount));

    visibleRows.forEach((row, idx) => {
      const y = bodyTop + idx * rowH;
      const cy = y + rowH / 2;

      if (row.kind === 'alert') {
        safeCtx.fillStyle = '#F59E0B';
        safeCtx.fillRect(6, y + 2, width - 12, Math.max(12, rowH - 4));
        safeCtx.fillStyle = '#0B1220';
        safeCtx.font = `bold ${Math.max(11, Math.floor(rowH * 0.52))}px sans-serif`;
        safeCtx.fillText(row.activeText ?? '', 16, cy);
        return;
      }

      const rowColour = row.colour ?? accent;
      const badgeW = Math.max(44, Math.floor(width * 0.14));
      safeCtx.fillStyle = rowColour;
      safeCtx.fillRect(8, y + 3, badgeW, Math.max(10, rowH - 6));

      safeCtx.fillStyle = contrastTextFor(rowColour);
      safeCtx.font = `bold ${Math.max(11, Math.floor(rowH * 0.48))}px sans-serif`;
      safeCtx.fillText(row.lineRef ?? '', 14, cy);

      // High-contrast white text for destination & ETA
      safeCtx.fillStyle = '#FFFFFF';
      safeCtx.font = `${Math.max(11, Math.floor(rowH * 0.48))}px sans-serif`;
      const cells = Array.isArray(row.cells) ? row.cells : [];
      const destText = cells[1]?.text ?? row.activeText ?? '';
      const etaText = cells[2]?.text ?? '';
      safeCtx.fillText(destText, badgeW + 18, cy);
      if (etaText) {
        safeCtx.fillText(etaText, Math.floor(width * 0.72), cy);
      }
    });
  }

  function render(board, dt = 0) {
    if (disposed) return;
    const safeDt = typeof dt === 'number' && Number.isFinite(dt) && dt > 0 ? dt : 0;
    const boardStyle = isPlainObject(board) && PIS_STYLES.includes(board.style) ? board.style : style;
    const reduced = Boolean(board?.reducedMotion);
    if (!reduced) {
      scrollOffset += scrollSpeedPxPerSec * safeDt;
    }

    const safeBoard = isPlainObject(board) ? board : layoutPisBoard({ style: boardStyle });
    if (ctx) {
      if (typeof ctx.clearRect === 'function') {
        ctx.clearRect(0, 0, width, height);
      }
      if (boardStyle === 'led-strip') {
        renderLedStrip(safeBoard, ctx);
      } else {
        renderLcdBoard(safeBoard, ctx);
      }
    }
    texture.needsUpdate = true;
  }

  function getScrollOffset() {
    return scrollOffset;
  }

  function isDisposed() {
    return disposed;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    texture.dispose();
    if (canvas) {
      if (Array.isArray(canvas._ops)) {
        canvas._ops.length = 0;
      }
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
    }
  }

  return {
    texture,
    render,
    getScrollOffset,
    dispose,
    isDisposed,
  };
}

export function describeForScreenReader(board, locale = 'zh') {
  const lang = normalizeLocale(locale);
  if (!isPlainObject(board)) {
    return localize('srEmpty', lang);
  }

  const parts = [];
  const title = lang === 'en'
    ? (board.header?.titleEn || board.header?.titleZh || '')
    : (board.header?.titleZh || board.header?.titleEn || '');
  if (title) parts.push(title);

  if (board.alertRow) {
    const alertText = lang === 'en' ? board.alertRow.textEn : board.alertRow.textZh;
    if (alertText) {
      parts.push(`${localize('srAlertPrefix', lang)}${alertText}`);
    }
  }

  const rows = Array.isArray(board.rows) ? board.rows : [];
  for (const row of rows) {
    if (!row || row.kind === 'alert') continue;
    const text = lang === 'en' ? (row.textEn || row.activeText || '') : (row.textZh || row.activeText || '');
    if (text) parts.push(text);
  }

  if (board.pagination && board.pagination.totalPages > 1) {
    parts.push(
      localize('pageIndicator', lang, {
        page: board.pagination.pageIndex + 1,
        total: board.pagination.totalPages,
      }),
    );
  }

  if (parts.length === 0) {
    return localize('srEmpty', lang);
  }
  const sep = lang === 'en' ? '. ' : '；';
  const end = lang === 'en' ? '.' : '。';
  return `${parts.join(sep)}${end}`;
}
