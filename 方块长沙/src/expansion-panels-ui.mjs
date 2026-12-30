import { localizedText } from './i18n.mjs';
import { FURNITURE_CATALOG } from './home-furniture.mjs';
import { CHIME_NOTES } from './home-toys.mjs';
import { listCanteenMenu } from './campus-facilities.mjs';
import {
  HOSPITAL_FREE_EXPERIENCES,
  listHospitalSupplies,
} from './campus-hospital-play.mjs';

function tr(zh, en, tFn) {
  if (typeof tFn === 'function') {
    const out = tFn(zh);
    if (typeof out === 'string' && out !== zh) return out;
  }
  return localizedText({ zh, en });
}

function formatPrice(amount, formatCoins, tFn) {
  if (!Number.isFinite(amount)) return '';
  if (typeof formatCoins === 'function') {
    return String(formatCoins(amount));
  }
  if (amount === 0) {
    return tr('免费（0 元）', 'Free (0 CNY)', tFn);
  }
  return `${amount} ${tr('元', 'CNY', tFn)}`;
}

function createEl(doc, tag, className, text) {
  const el = doc.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

function createButton(doc, { className, label, onClick, disabled = false, dataset = {} }) {
  const btn = createEl(doc, 'button', className, label);
  btn.type = 'button';
  btn.disabled = Boolean(disabled);
  for (const [key, val] of Object.entries(dataset)) {
    if (val !== undefined && val !== null) {
      btn.dataset[key] = String(val);
    }
  }
  if (typeof onClick === 'function') {
    btn.onclick = event => {
      if (!btn.disabled) onClick(event);
    };
  }
  return btn;
}

function createIconBadge(doc, kind) {
  const wrap = createEl(doc, 'span', 'v7-exp-icon');
  wrap.setAttribute('aria-hidden', 'true');
  wrap.dataset.iconKind = kind;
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
    if (kind === 'transit') {
      path.setAttribute('d', 'M5 16V7a3 3 0 0 1 3-3h8a3 3 0 0 1 3 3v9M4 16h16M7 19l-1 2M17 19l1 2M7 11h10');
    } else if (kind === 'home') {
      path.setAttribute('d', 'M3 10.5L12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1v-9.5z');
    } else {
      path.setAttribute('d', 'M12 3l8 4-8 4-8-4 8-4zM5 10v6c0 2 3.1 4 7 4s7-2 7-4v-6');
    }
    svg.appendChild(path);
    wrap.appendChild(svg);
  } else {
    wrap.textContent = kind === 'transit' ? 'TR' : kind === 'home' ? 'HM' : 'PC';
  }
  return wrap;
}

function createCardHeader(doc, { iconKind, title, subtitle, pillText, pillTone = 'neutral', pillStatus }) {
  const head = createEl(doc, 'header', 'v7-exp-head');
  const titleGroup = createEl(doc, 'div', 'v7-exp-title-group');
  titleGroup.appendChild(createIconBadge(doc, iconKind));

  const textWrap = createEl(doc, 'div');
  textWrap.appendChild(createEl(doc, 'h3', 'v7-exp-title', title));
  if (subtitle) {
    textWrap.appendChild(createEl(doc, 'p', 'v7-exp-subtitle', subtitle));
  }
  titleGroup.appendChild(textWrap);
  head.appendChild(titleGroup);

  if (pillText) {
    const pill = createEl(doc, 'span', 'v7-exp-pill', pillText);
    pill.dataset.tone = pillTone;
    if (pillStatus) pill.dataset.status = pillStatus;
    head.appendChild(pill);
  }
  return head;
}

function resolveTransitModeLabel(mode, t) {
  if (mode === 'bus') return tr('公交', 'Bus', t);
  if (mode === 'metro') return tr('地铁', 'Metro', t);
  if (mode === 'maglev') return tr('磁浮快线', 'Maglev', t);
  return tr('公共交通', 'Transit', t);
}

function resolveTransitFareText(snapshot, formatCoins, t) {
  const mode = snapshot?.mode;
  const fareObj = snapshot?.fare;
  const rawYuan = fareObj?.settled === false && Number.isFinite(fareObj?.estimatedYuan)
    ? fareObj.estimatedYuan
    : (fareObj?.amountYuan ?? fareObj?.estimatedYuan ?? fareObj?.fareYuan ?? snapshot?.fareYuan);

  if (mode === 'bus') {
    const yuan = Number.isFinite(rawYuan) ? rawYuan : 2;
    return `${formatPrice(yuan, formatCoins, t)} · ${tr('一票制', 'Flat fare', t)}`;
  }
  if (mode === 'metro') {
    if (Number.isFinite(rawYuan)) {
      return `${formatPrice(rawYuan, formatCoins, t)} · ${tr('按站计费', 'Distance-based', t)}`;
    }
    return tr('2 元起按站计费', 'From 2 CNY by station', t);
  }
  if (mode === 'maglev') {
    if (Number.isFinite(rawYuan)) {
      return `${formatPrice(rawYuan, formatCoins, t)} · ${tr('磁浮分段票价', 'Maglev zone fare', t)}`;
    }
    return tr('10 元（㮾梨）/ 20 元（机场）', '10 CNY (Langli) / 20 CNY (Airport)', t);
  }
  return '';
}

/**
 * 1. Transit Ride Card (Bus / Metro / Maglev)
 */
export function buildTransitRideCard(doc, {
  snapshot = null,
  onBoardBus,
  onBoardMetro,
  onStartMaglev,
  onSkipStop,
  onAlight,
  t,
  formatCoins,
} = {}) {
  const mode = snapshot?.mode ?? 'none';
  const isActive = Boolean(snapshot && (snapshot.active || (mode && mode !== 'none')));
  const card = createEl(doc, 'section', 'v7-exp-card v7-exp-transit');
  card.dataset.mode = mode;

  if (!isActive) {
    card.appendChild(createCardHeader(doc, {
      iconKind: 'transit',
      title: tr('长沙公共交通', 'Changsha Transit', t),
      subtitle: tr('公交 · 地铁 · 磁浮快线 1:1 现实票价', 'Bus · Metro · Maglev 1:1 real fares', t),
      pillText: tr('候车中', 'Idle', t),
      pillTone: 'neutral',
      pillStatus: 'ready',
    }));

    const fareSection = createEl(doc, 'div', 'v7-exp-section');
    fareSection.appendChild(createEl(doc, 'h4', 'v7-exp-section-title', tr('现实票价参考', 'Fare Guide', t)));

    const rows = [
      [tr('常规公交', 'City Bus', t), `${formatPrice(2, formatCoins, t)} (${tr('一票制', 'Flat', t)})`],
      [tr('长沙地铁', 'Changsha Metro', t), tr('2 元起 · 按站分段计费', 'From 2 CNY · by station', t)],
      [tr('磁浮快线', 'Maglev Express', t), tr('10 元（㮾梨）/ 20 元（机场）', '10 CNY (Langli) / 20 CNY (Airport)', t)],
    ];
    for (const [label, value] of rows) {
      const row = createEl(doc, 'div', 'v7-exp-meta-row');
      row.appendChild(createEl(doc, 'span', '', label));
      row.appendChild(createEl(doc, 'span', 'v7-exp-meta-strong v7-exp-num', value));
      fareSection.appendChild(row);
    }
    card.appendChild(fareSection);

    const actions = createEl(doc, 'div', 'v7-exp-actions');
    actions.appendChild(createButton(doc, {
      className: 'v7-exp-btn-primary',
      label: tr(`乘公交 (${formatPrice(2, formatCoins, t)})`, `Board Bus (${formatPrice(2, formatCoins, t)})`, t),
      onClick: onBoardBus,
      dataset: { action: 'board-bus' },
    }));
    actions.appendChild(createButton(doc, {
      className: 'v7-exp-btn-secondary',
      label: tr('乘地铁 (按站计费)', 'Board Metro (By Stop)', t),
      onClick: onBoardMetro,
      dataset: { action: 'board-metro' },
    }));
    actions.appendChild(createButton(doc, {
      className: 'v7-exp-btn-secondary',
      label: tr('乘磁浮 (10 / 20 元)', 'Maglev (10 / 20 CNY)', t),
      onClick: onStartMaglev,
      dataset: { action: 'start-maglev' },
    }));
    card.appendChild(actions);
    return card;
  }

  const modeLabel = resolveTransitModeLabel(mode, t);
  const lineTitle = snapshot.lineName || snapshot.lineId || modeLabel;
  const dirLabel = snapshot.direction ? `${tr('开往', 'Bound for', t)} ${snapshot.direction}` : modeLabel;
  const isArriving = Boolean(snapshot.pis?.isArriving || snapshot.status === 'alighting');

  card.appendChild(createCardHeader(doc, {
    iconKind: 'transit',
    title: `${modeLabel} · ${lineTitle}`,
    subtitle: dirLabel,
    pillText: isArriving ? tr('即将到站', 'Arriving', t) : tr('行驶中', 'In Transit', t),
    pillTone: 'gold',
    pillStatus: 'active',
  }));

  // Bilingual PIS bar
  const pis = snapshot.pis;
  if (pis && (pis.zh || pis.en || (Array.isArray(pis.routeStrip) && pis.routeStrip.length > 0))) {
    const pisBox = createEl(doc, 'div', 'v7-exp-pis');
    if (pis.zh) pisBox.appendChild(createEl(doc, 'p', 'v7-exp-pis-zh', pis.zh));
    if (pis.en) pisBox.appendChild(createEl(doc, 'p', 'v7-exp-pis-en', pis.en));
    if (Array.isArray(pis.routeStrip) && pis.routeStrip.length > 0) {
      const strip = createEl(doc, 'div', 'v7-exp-route-strip');
      for (const stop of pis.routeStrip.slice(0, 12)) {
        const chip = createEl(doc, 'span', 'v7-exp-stop-chip', stop.name || stop.stationId || '');
        if (stop.state) chip.dataset.state = stop.state;
        strip.appendChild(chip);
      }
      pisBox.appendChild(strip);
    }
    card.appendChild(pisBox);
  }

  // Stop & Fare Info
  const infoSection = createEl(doc, 'div', 'v7-exp-section');
  const curStopRow = createEl(doc, 'div', 'v7-exp-meta-row');
  curStopRow.appendChild(createEl(doc, 'span', '', tr('当前站', 'Current Stop', t)));
  curStopRow.appendChild(createEl(doc, 'span', 'v7-exp-meta-strong', snapshot.currentStopName || '--'));
  infoSection.appendChild(curStopRow);

  const nextStopRow = createEl(doc, 'div', 'v7-exp-meta-row');
  nextStopRow.appendChild(createEl(doc, 'span', '', tr('下一站', 'Next Stop', t)));
  nextStopRow.appendChild(createEl(
    doc,
    'span',
    'v7-exp-meta-strong',
    snapshot.nextStopName || tr('终点站', 'Terminus', t),
  ));
  infoSection.appendChild(nextStopRow);

  const fareRow = createEl(doc, 'div', 'v7-exp-meta-row');
  fareRow.appendChild(createEl(doc, 'span', '', tr('本程票价', 'Fare', t)));
  fareRow.appendChild(createEl(doc, 'span', 'v7-exp-meta-strong v7-exp-num', resolveTransitFareText(snapshot, formatCoins, t)));
  infoSection.appendChild(fareRow);
  card.appendChild(infoSection);

  // Controls: Skip Stop + Alight
  const actions = createEl(doc, 'div', 'v7-exp-actions');
  actions.appendChild(createButton(doc, {
    className: 'v7-exp-btn-secondary',
    label: tr('跳站 / 下一站', 'Skip Stop', t),
    disabled: snapshot.status === 'alighting' || !snapshot.nextStopName,
    onClick: () => {
      if (typeof onSkipStop === 'function') onSkipStop(snapshot);
    },
    dataset: { action: 'skip-stop' },
  }));
  actions.appendChild(createButton(doc, {
    className: 'v7-exp-btn-primary',
    label: tr('下车', 'Alight', t),
    onClick: () => {
      if (typeof onAlight === 'function') onAlight(snapshot);
    },
    dataset: { action: 'alight' },
  }));
  card.appendChild(actions);

  return card;
}

function resolveFurnitureMeta(entry) {
  const fId = entry?.furnitureId || entry?.id || '';
  const catalogSpec = fId && Object.hasOwn(FURNITURE_CATALOG, fId) ? FURNITURE_CATALOG[fId] : null;
  const name = entry?.name || catalogSpec?.name || fId || '家具';
  const price = Number.isFinite(entry?.price) ? entry.price : catalogSpec?.price;
  const defaultActionLabel = catalogSpec?.interactions?.[0]?.label || null;
  return { fId, name, price, defaultActionLabel };
}

function resolveInteractButtonLabel(entry, meta, t) {
  if (meta.fId === 'floor-lamp' || entry?.category === 'lighting') {
    const isOn = entry?.state === 'on' || entry?.active === true;
    return isOn ? tr('关灯', 'Light Off', t) : tr('开灯', 'Light On', t);
  }
  if (meta.fId === 'oscillating-fan' || entry?.category === 'appliance') {
    const isOn = entry?.state === 'on' || entry?.state === 'cooling' || entry?.active === true;
    return isOn ? tr('关闭风扇/设备', 'Turn Off', t) : tr('开启风扇/设备', 'Turn On', t);
  }
  return meta.defaultActionLabel || tr('互动', 'Interact', t);
}

/**
 * 2. Home Living & Changsha Toys Card
 */
export function buildHomeLivingCard(doc, {
  homeState = null,
  toysState = null,
  inventory = [],
  placements = [],
  onPlace,
  onMove,
  onRemove,
  onToggleInteract,
  onDrawDialect,
  onPluckChime,
  onSpinSnack,
  t,
  formatCoins,
} = {}) {
  const card = createEl(doc, 'section', 'v7-exp-card v7-exp-home');
  const mounted = Boolean(homeState?.mounted);

  card.appendChild(createCardHeader(doc, {
    iconKind: 'home',
    title: homeState?.homeId ? `${tr('屋里空间', 'Home Living', t)} · ${homeState.homeId}` : tr('屋里空间与小玩具', 'Home Living & Toys', t),
    subtitle: tr('家具布置 · 灯光风扇控制 · 长沙屋里小玩具', 'Furniture · Appliances · Changsha Toys', t),
    pillText: mounted ? tr('已入住', 'Mounted', t) : tr('待布置', 'Unmounted', t),
    pillTone: mounted ? 'jade' : 'neutral',
    pillStatus: mounted ? 'ready' : undefined,
  }));

  // Section 1: Placed Furniture & Lighting / Fan Controls
  const placedSection = createEl(doc, 'div', 'v7-exp-section');
  placedSection.appendChild(createEl(doc, 'h4', 'v7-exp-section-title', tr('已摆放家具与设备控制', 'Placed Furniture & Controls', t)));

  const safePlacements = Array.isArray(placements) ? placements : [];
  if (safePlacements.length === 0) {
    placedSection.appendChild(createEl(doc, 'p', 'v7-exp-empty', tr('屋内暂未摆放家具，可从下方已购清单直接摆放。', 'No furniture placed yet. Place items from your inventory below.', t)));
  } else {
    const list = createEl(doc, 'ul', 'v7-exp-list');
    for (const p of safePlacements) {
      const meta = resolveFurnitureMeta(p);
      const instanceId = p.instanceId || p.id || meta.fId;
      const li = createEl(doc, 'li', 'v7-exp-item');
      li.dataset.furnitureId = meta.fId;

      const info = createEl(doc, 'div', 'v7-exp-item-info');
      info.appendChild(createEl(doc, 'span', 'v7-exp-item-name', meta.name));
      const stateText = p.state ? `${tr('状态', 'State', t)}: ${p.state}` : tr('已摆放', 'Placed', t);
      const priceText = Number.isFinite(meta.price) ? ` · ${formatPrice(meta.price, formatCoins, t)}` : '';
      info.appendChild(createEl(doc, 'span', 'v7-exp-item-meta v7-exp-num', `${stateText}${priceText}`));
      li.appendChild(info);

      const itemActions = createEl(doc, 'div', 'v7-exp-item-actions');
      itemActions.appendChild(createButton(doc, {
        className: 'v7-exp-btn-chip',
        label: resolveInteractButtonLabel(p, meta, t),
        onClick: () => {
          if (typeof onToggleInteract === 'function') onToggleInteract(instanceId, p);
        },
        dataset: { action: 'toggle-interact', instanceId },
      }));
      itemActions.appendChild(createButton(doc, {
        className: 'v7-exp-btn-chip',
        label: tr('移动', 'Move', t),
        onClick: () => {
          if (typeof onMove === 'function') onMove(instanceId, p);
        },
        dataset: { action: 'move-furniture', instanceId },
      }));
      itemActions.appendChild(createButton(doc, {
        className: 'v7-exp-btn-chip',
        label: tr('收起', 'Remove', t),
        onClick: () => {
          if (typeof onRemove === 'function') onRemove(instanceId, p);
        },
        dataset: { action: 'remove-furniture', instanceId },
      }));
      li.appendChild(itemActions);
      list.appendChild(li);
    }
    placedSection.appendChild(list);
  }
  card.appendChild(placedSection);

  // Section 2: Owned Inventory ready to place
  const safeInventory = Array.isArray(inventory) ? inventory : [];
  if (safeInventory.length > 0) {
    const invSection = createEl(doc, 'div', 'v7-exp-section');
    invSection.appendChild(createEl(doc, 'h4', 'v7-exp-section-title', tr('已购家具清单（1:1 现实标价）', 'Owned Furniture (1:1 Price)', t)));
    const invList = createEl(doc, 'ul', 'v7-exp-list');
    for (const item of safeInventory) {
      const meta = resolveFurnitureMeta(item);
      const li = createEl(doc, 'li', 'v7-exp-item');
      const info = createEl(doc, 'div', 'v7-exp-item-info');
      info.appendChild(createEl(doc, 'span', 'v7-exp-item-name', meta.name));
      const qtyText = Number.isFinite(item.quantity) ? ` ×${item.quantity}` : '';
      const priceText = Number.isFinite(meta.price) ? formatPrice(meta.price, formatCoins, t) : '';
      info.appendChild(createEl(doc, 'span', 'v7-exp-item-meta v7-exp-num', `${priceText}${qtyText}`));
      li.appendChild(info);

      li.appendChild(createButton(doc, {
        className: 'v7-exp-btn-chip',
        label: tr('摆放', 'Place', t),
        onClick: () => {
          if (typeof onPlace === 'function') onPlace(meta.fId, item);
        },
        dataset: { action: 'place-furniture', furnitureId: meta.fId },
      }));
      invList.appendChild(li);
    }
    invSection.appendChild(invList);
    card.appendChild(invSection);
  }

  // Section 3: Changsha Home Toys (Dialect Slip + 5-Note Wind Chime + Snack Wheel)
  const toysSection = createEl(doc, 'div', 'v7-exp-section');
  toysSection.appendChild(createEl(doc, 'h4', 'v7-exp-section-title', tr('屋里小玩具', 'Changsha Home Toys', t)));

  // 3a. Dialect Slip
  const dialect = toysState?.dialect;
  const dialectBox = createEl(doc, 'div', 'v7-exp-dialect-box');
  if (dialect && dialect.phrase) {
    const titleLine = dialect.pinyin ? `${dialect.phrase}（${dialect.pinyin}）` : dialect.phrase;
    dialectBox.appendChild(createEl(doc, 'span', 'v7-exp-dialect-phrase', titleLine));
    if (dialect.meaning) {
      dialectBox.appendChild(createEl(doc, 'p', 'v7-exp-dialect-meaning', dialect.meaning));
    }
    if (dialect.scene) {
      dialectBox.appendChild(createEl(doc, 'span', 'v7-exp-item-meta', dialect.scene));
    }
  } else {
    dialectBox.appendChild(createEl(doc, 'p', 'v7-exp-empty', tr('抽一支长沙方言签，看看今日地道俚语与释义。', 'Draw a Changsha dialect slip to view phrase and meaning.', t)));
  }
  toysSection.appendChild(dialectBox);
  toysSection.appendChild(createButton(doc, {
    className: 'v7-exp-btn-secondary',
    label: tr('抽长沙方言签', 'Draw Dialect Slip', t),
    onClick: () => {
      if (typeof onDrawDialect === 'function') onDrawDialect();
    },
    dataset: { action: 'draw-dialect' },
  }));

  // 3b. Pentatonic Wind Chime (宫商角徵羽)
  const chimeRow = createEl(doc, 'div', 'v7-exp-chime-row');
  const activeChimeIdx = toysState?.chime?.lastNoteIndex;
  const activeChimeNote = toysState?.chime?.lastNote;
  CHIME_NOTES.forEach((note, idx) => {
    const isCurrent = activeChimeIdx === idx || activeChimeNote === note;
    chimeRow.appendChild(createButton(doc, {
      className: 'v7-exp-btn-chip',
      label: note,
      onClick: () => {
        if (typeof onPluckChime === 'function') onPluckChime(idx, note);
      },
      dataset: {
        action: 'pluck-chime',
        noteIndex: idx,
        note,
        active: isCurrent ? 'true' : 'false',
      },
    }));
  });
  toysSection.appendChild(chimeRow);

  // 3c. Snack Wheel
  const spinner = toysState?.spinner;
  const hitSnack = spinner?.selectedSlice || spinner?.result || spinner?.currentSlice || spinner?.label || null;
  if (hitSnack) {
    toysSection.appendChild(createEl(
      doc,
      'div',
      'v7-exp-snack-result',
      `${tr('命中夜宵', 'Snack Pick', t)}：${hitSnack}`,
    ));
  }
  toysSection.appendChild(createButton(doc, {
    className: 'v7-exp-btn-primary',
    label: tr('转动夜宵转盘', 'Spin Snack Wheel', t),
    onClick: () => {
      if (typeof onSpinSnack === 'function') onSpinSnack();
    },
    dataset: { action: 'spin-snack' },
  }));

  card.appendChild(toysSection);
  return card;
}

/**
 * 3. Precinct Activity Card (Yuelu Campus / Hospital Convenience)
 */
export function buildPrecinctActivityCard(doc, {
  nearbyPrecinct = null,
  onShootBasketball,
  onRunTrack400m,
  onQuoteHospitalSupply,
  onTriggerHospitalExperience,
  t,
  formatCoins,
} = {}) {
  const card = createEl(doc, 'section', 'v7-exp-card v7-exp-precinct');

  if (!nearbyPrecinct || !nearbyPrecinct.kind) {
    card.dataset.precinctKind = 'none';
    card.appendChild(createCardHeader(doc, {
      iconKind: 'precinct',
      title: tr('高校与医院生活片区', 'Campus & Hospital Precincts', t),
      subtitle: tr('走近岳麓山高校操场/食堂或医院便民区即可互动', 'Approach campus or hospital precincts to interact', t),
      pillText: tr('未进入片区', 'Out of Range', t),
      pillTone: 'neutral',
    }));
    card.appendChild(createEl(doc, 'p', 'v7-exp-empty', tr('所有操场运动与医院自助服务均零前置门槛自由体验。', 'All campus sports and hospital convenience services are freely accessible.', t)));
    return card;
  }

  const kind = nearbyPrecinct.kind;
  card.dataset.precinctKind = kind;
  const distText = Number.isFinite(nearbyPrecinct.distanceMeters)
    ? `${Math.round(nearbyPrecinct.distanceMeters)} m`
    : tr('片区内', 'In Precinct', t);

  if (kind === 'campus') {
    card.appendChild(createCardHeader(doc, {
      iconKind: 'precinct',
      title: nearbyPrecinct.name || tr('岳麓山高校片区', 'Yuelu Campus Precinct', t),
      subtitle: tr('自由投篮 · 400m 跑道 · 1:1 现实学生食堂', 'Basketball · 400m Track · 1:1 Student Canteen', t),
      pillText: `${tr('高校', 'Campus', t)} · ${distText}`,
      pillTone: 'jade',
      pillStatus: 'ready',
    }));

    const sportSection = createEl(doc, 'div', 'v7-exp-section');
    sportSection.appendChild(createEl(doc, 'h4', 'v7-exp-section-title', tr('操场自由运动（免费）', 'Free Campus Sports', t)));
    const sportActions = createEl(doc, 'div', 'v7-exp-actions');
    sportActions.appendChild(createButton(doc, {
      className: 'v7-exp-btn-primary',
      label: tr('操场投篮', 'Shoot Basketball', t),
      onClick: () => {
        if (typeof onShootBasketball === 'function') onShootBasketball(nearbyPrecinct);
      },
      dataset: { action: 'shoot-basketball' },
    }));
    sportActions.appendChild(createButton(doc, {
      className: 'v7-exp-btn-secondary',
      label: tr('400m 跑道开跑', 'Run 400m Track', t),
      onClick: () => {
        if (typeof onRunTrack400m === 'function') onRunTrack400m(nearbyPrecinct);
      },
      dataset: { action: 'run-track-400m' },
    }));
    sportSection.appendChild(sportActions);
    card.appendChild(sportSection);

    const canteenSection = createEl(doc, 'div', 'v7-exp-section');
    canteenSection.appendChild(createEl(doc, 'h4', 'v7-exp-section-title', tr('学生食堂菜单（1:1 现实物价）', 'Student Canteen Menu (1:1 Price)', t)));
    canteenSection.appendChild(createEl(doc, 'p', 'v7-exp-item-meta', tr('打菜窗口免费附赠紫菜蛋花汤', 'Complimentary seaweed egg-drop soup included', t)));

    const menuItems = Array.isArray(nearbyPrecinct.canteenMenu) && nearbyPrecinct.canteenMenu.length > 0
      ? nearbyPrecinct.canteenMenu
      : listCanteenMenu().slice(0, 6);
    const menuList = createEl(doc, 'ul', 'v7-exp-list');
    for (const dish of menuItems) {
      const li = createEl(doc, 'li', 'v7-exp-item');
      const info = createEl(doc, 'div', 'v7-exp-item-info');
      info.appendChild(createEl(doc, 'span', 'v7-exp-item-name', dish.name));
      if (dish.note) {
        info.appendChild(createEl(doc, 'span', 'v7-exp-item-meta', dish.note));
      }
      li.appendChild(info);
      const yuan = dish.priceYuan ?? dish.priceCoins ?? dish.price ?? 0;
      li.appendChild(createEl(doc, 'span', 'v7-exp-pill v7-exp-num', formatPrice(yuan, formatCoins, t)));
      menuList.appendChild(li);
    }
    canteenSection.appendChild(menuList);
    card.appendChild(canteenSection);
    return card;
  }

  // Hospital Precinct
  card.appendChild(createCardHeader(doc, {
    iconKind: 'precinct',
    title: nearbyPrecinct.name || tr('医院便民服务区', 'Hospital Convenience Area', t),
    subtitle: tr('免费自助体检 · 1:1 现实便民药房补给', 'Free Self-Check · 1:1 Convenience Supplies', t),
    pillText: `${tr('医院便民', 'Hospital', t)} · ${distText}`,
    pillTone: 'gold',
    pillStatus: 'active',
  }));

  const freeSection = createEl(doc, 'div', 'v7-exp-section');
  freeSection.appendChild(createEl(doc, 'h4', 'v7-exp-section-title', tr('免费便民体验', 'Free Convenience Services', t)));
  const freeActions = createEl(doc, 'div', 'v7-exp-actions');
  const experiences = Array.isArray(nearbyPrecinct.freeExperiences) && nearbyPrecinct.freeExperiences.length > 0
    ? nearbyPrecinct.freeExperiences
    : Object.values(HOSPITAL_FREE_EXPERIENCES);

  for (const exp of experiences) {
    freeActions.appendChild(createButton(doc, {
      className: 'v7-exp-btn-primary',
      label: `${exp.name} (${formatPrice(0, formatCoins, t)})`,
      onClick: () => {
        if (typeof onTriggerHospitalExperience === 'function') {
          onTriggerHospitalExperience(exp.id, nearbyPrecinct);
        }
      },
      dataset: { action: 'trigger-hospital-experience', experienceId: exp.id },
    }));
  }
  freeSection.appendChild(freeActions);
  card.appendChild(freeSection);

  const supplySection = createEl(doc, 'div', 'v7-exp-section');
  supplySection.appendChild(createEl(doc, 'h4', 'v7-exp-section-title', tr('便民补给（1:1 现实药房定价）', 'Convenience Supplies (1:1 Price)', t)));
  const supplies = Array.isArray(nearbyPrecinct.supplies) && nearbyPrecinct.supplies.length > 0
    ? nearbyPrecinct.supplies
    : listHospitalSupplies();
  const supplyList = createEl(doc, 'ul', 'v7-exp-list');
  for (const item of supplies) {
    const li = createEl(doc, 'li', 'v7-exp-item');
    const info = createEl(doc, 'div', 'v7-exp-item-info');
    info.appendChild(createEl(doc, 'span', 'v7-exp-item-name', item.name));
    const yuan = item.priceYuan ?? item.price ?? 0;
    const effectNote = item.statusEffect?.label ? ` · ${item.statusEffect.label}` : '';
    info.appendChild(createEl(doc, 'span', 'v7-exp-item-meta v7-exp-num', `${formatPrice(yuan, formatCoins, t)}${effectNote}`));
    li.appendChild(info);

    li.appendChild(createButton(doc, {
      className: 'v7-exp-btn-chip',
      label: tr('选购', 'Select', t),
      onClick: () => {
        if (typeof onQuoteHospitalSupply === 'function') {
          onQuoteHospitalSupply(item.id, item, nearbyPrecinct);
        }
      },
      dataset: { action: 'quote-hospital-supply', itemId: item.id },
    }));
    supplyList.appendChild(li);
  }
  supplySection.appendChild(supplyList);
  card.appendChild(supplySection);

  return card;
}

const STREET_TOY_EN_META = Object.freeze({
  'folding-stool': Object.freeze({
    name: 'Folding Stool',
    description: 'Pop-open stool for riverside breezes and alley noodle lines',
  }),
  'glow-wand': Object.freeze({
    name: 'Glow Wand',
    description: 'Self-lit cheer wand for riverside nights and Jiefang West',
  }),
  'mini-fan': Object.freeze({
    name: 'Mini Fan',
    description: 'Pocket fan for a refreshing Changsha summer breeze',
  }),
  'badminton-racket': Object.freeze({
    name: 'Badminton Racket',
    description: 'Casual street racket for a quick evening rally',
  }),
});

const STREET_TRICK_PRESET_EN_META = Object.freeze({
  'changsha-square-dance': Object.freeze({
    name: 'Star City Square Dance',
    subtitle: '4-beat Xiangjiang evening groove · step & clap',
  }),
  'huagu-step': Object.freeze({
    name: 'Huagu Opera Footwork',
    subtitle: 'Classic Changsha folk gong beat · spin & pose',
  }),
});

const STREET_TRICK_ACTION_LABELS = Object.freeze({
  'step-left': Object.freeze({ zh: '左踏', en: 'Step Left' }),
  'step-right': Object.freeze({ zh: '右踏', en: 'Step Right' }),
  hop: Object.freeze({ zh: '轻跳', en: 'Hop' }),
  spin: Object.freeze({ zh: '转身', en: 'Spin' }),
  clap: Object.freeze({ zh: '拍手', en: 'Clap' }),
});

const DEFAULT_STREET_TRICK_ACTIONS = Object.freeze([
  'step-left',
  'step-right',
  'hop',
  'spin',
  'clap',
]);

function resolveStreetActionLabel(action, t) {
  const entry = STREET_TRICK_ACTION_LABELS[action];
  if (!entry) return String(action || '');
  return tr(entry.zh, entry.en, t);
}

export function streetTrickFeedbackText(feedback) {
  if (!feedback) return '';
  const { kind, type, hitGrade, grade, reason, message } = feedback;
  const key = kind === 'grace-saved' || feedback.usedGrace
    ? 'grace-saved' : hitGrade ?? type ?? reason ?? grade ?? kind;
  switch (key) {
    case 'perfect': return localizedText({ zh: '精准卡点！', en: 'Perfect timing!' });
    case 'good': return localizedText({ zh: '稳稳接住！', en: 'Good timing!' });
    case 'grace-saved': return localizedText({ zh: '节奏微偏，已触发容错缓冲，稳住接上下一拍！', en: 'Grace used! Keep your streak going on the next beat.' });
    case 'early':
    case 'early-input': return localizedText({ zh: '稍微抢拍了，等节拍靠近中心再按', en: 'Too early. Wait for the center of the beat.' });
    case 'late':
    case 'late-input': return localizedText({ zh: '晚了一拍，直接跟上下一个动作', en: 'Too late. Try the next move.' });
    case 'wrong-action': return localizedText({ zh: '动作按错啦，看清下一步提示', en: 'Wrong move. Watch the next prompt.' });
    case 'repeated-key': return localizedText({ zh: '连续重复按键无效，切换不同动作继续', en: 'Repeated key. Try a different move.' });
    case 'miss':
    case 'timeout-miss': return localizedText({ zh: '错过这一拍，稳住节奏跟上下一拍', en: 'Missed the beat. Catch the next one.' });
    case 'complete': return localizedText({ zh: '街头节拍套路完成！干得漂亮', en: 'Street rhythm trick completed!' });
    case 'cancel': return localizedText({ zh: '已结束本轮街头节拍', en: 'Street trick cancelled.' });
    default: return localizedText({ zh: message || '调整节奏，继续下一拍', en: 'Find the rhythm and try the next beat.' });
  }
}

/**
 * 4. Street Play Card (Local Street Props & Rhythm Tricks)
 */
export function buildStreetPlayCard(doc, {
  toys = [],
  presets = [],
  actions = DEFAULT_STREET_TRICK_ACTIONS,
  toysState = null,
  trickState = null,
  onHoldToy,
  onUseProp,
  onStowToy,
  onUnequipSlot,
  onWave,
  onNod,
  onStartTrick,
  onTrickInput,
  onCancelTrick,
  t,
} = {}) {
  const card = createEl(doc, 'section', 'v7-exp-card');
  card.dataset.cardKind = 'street';

  const blocked = Boolean(toysState?.blocked);
  const heldSku = typeof toysState?.held === 'string' && toysState.held ? toysState.held : null;
  const activeGesture = typeof toysState?.action === 'string' && toysState.action ? toysState.action : null;
  const equipment = toysState?.equipment && typeof toysState.equipment === 'object' ? toysState.equipment : {};
  const hornReady = toysState?.hornReady !== false;
  const trickActive = Boolean(trickState && trickState.phase === 'active');

  let pillText = tr('街头畅玩', 'Ready', t);
  let pillTone = 'jade';
  let pillStatus = 'ready';
  if (blocked) {
    pillText = tr('需下车到户外', 'On foot outdoors', t);
    pillTone = 'cinnabar';
    pillStatus = 'blocked';
  } else if (trickActive) {
    pillText = tr('节拍进行中', 'Trick Active', t);
    pillTone = 'gold';
    pillStatus = 'active';
  } else if (heldSku) {
    pillText = tr('手持道具中', 'Holding Prop', t);
    pillTone = 'jade';
    pillStatus = 'ready';
  }

  card.appendChild(createCardHeader(doc, {
    iconKind: 'street',
    title: tr('街头玩耍', 'Street Play', t),
    subtitle: tr('随身街头道具 · 零门槛节拍套路 · 随时开玩', 'Street Props · Zero-Barrier Rhythm Tricks', t),
    pillText,
    pillTone,
    pillStatus,
  }));

  if (blocked) {
    const notice = createEl(
      doc,
      'p',
      'v7-exp-empty',
      tr(
        '当前处于骑行、室内或拍照模式，请下车回到户外街头后再玩道具或节拍套路。',
        'Currently riding, indoors, or in photo mode. Step outside on foot to play street props and tricks.',
        t,
      ),
    );
    notice.dataset.streetBlocked = 'true';
    card.appendChild(notice);
  }

  // Section 1: Street Props
  const propSection = createEl(doc, 'div', 'v7-exp-section');
  propSection.appendChild(createEl(doc, 'h4', 'v7-exp-section-title', tr('随身街头道具', 'Street Props', t)));

  const toyList = Array.isArray(toys) ? toys : [];
  const heldToyMeta = heldSku ? toyList.find(item => item?.sku === heldSku) : null;
  if (heldSku || toysState?.status || !hornReady) {
    const statusRow = createEl(doc, 'div', 'v7-exp-meta-row');
    const bits = [];
    if (heldSku) {
      const heldEn = STREET_TOY_EN_META[heldSku]?.name || heldSku;
      const heldLabel = tr(heldToyMeta?.name || heldSku, heldEn, t);
      bits.push(`${tr('当前手持', 'Holding', t)}: ${heldLabel}`);
    }
    if (toysState?.status) {
      const secs = Number.isFinite(toysState.statusRemainingMs) && toysState.statusRemainingMs > 0
        ? ` (${Math.ceil(toysState.statusRemainingMs / 1000)}s)`
        : '';
      const statusLabel = toysState.status === 'cool'
        ? tr('清凉状态', 'Cool breeze', t)
        : toysState.status === 'warm'
          ? tr('暖意状态', 'Warm', t)
          : String(toysState.status);
      bits.push(`${statusLabel}${secs}`);
    }
    if (!hornReady) {
      bits.push(tr('喇叭冷却中（1.25s）', 'Horn cooling down (1.25s)', t));
    }
    statusRow.appendChild(createEl(doc, 'span', 'v7-exp-meta-strong', bits.join(' · ')));
    propSection.appendChild(statusRow);
  }

  if (toyList.length > 0) {
    const ul = createEl(doc, 'ul', 'v7-exp-list');
    for (const toy of toyList) {
      if (!toy || !toy.sku) continue;
      const li = createEl(doc, 'li', 'v7-exp-item');
      const info = createEl(doc, 'div', 'v7-exp-item-info');
      const enMeta = STREET_TOY_EN_META[toy.sku];
      info.appendChild(createEl(doc, 'span', 'v7-exp-item-name', tr(toy.name || toy.sku, enMeta?.name || toy.sku, t)));
      if (toy.description || enMeta?.description) {
        info.appendChild(createEl(
          doc,
          'span',
          'v7-exp-item-meta',
          tr(toy.description || '', enMeta?.description || toy.description || '', t),
        ));
      }
      li.appendChild(info);

      const itemActions = createEl(doc, 'div', 'v7-exp-item-actions');
      const isHeld = heldSku === toy.sku;
      itemActions.appendChild(createButton(doc, {
        className: 'v7-exp-btn-chip',
        label: isHeld ? tr('已手持', 'Held', t) : tr('手持', 'Hold', t),
        onClick: () => {
          if (typeof onHoldToy === 'function') onHoldToy(toy.sku, toy);
        },
        dataset: { action: 'toy-hold', sku: toy.sku, active: isHeld ? 'true' : 'false' },
      }));
      itemActions.appendChild(createButton(doc, {
        className: 'v7-exp-btn-primary',
        label: tr('玩一下', 'Play', t),
        onClick: () => {
          if (typeof onUseProp === 'function') onUseProp(toy.sku, toy);
        },
        dataset: { action: 'toy-use-prop', sku: toy.sku },
      }));
      li.appendChild(itemActions);
      ul.appendChild(li);
    }
    propSection.appendChild(ul);
  } else {
    propSection.appendChild(createEl(doc, 'p', 'v7-exp-empty', tr('街头道具正在准备中', 'Street props loading', t)));
  }

  const propControls = createEl(doc, 'div', 'v7-exp-actions');
  propControls.appendChild(createButton(doc, {
    className: 'v7-exp-btn-secondary',
    label: tr('收起道具', 'Stow Prop', t),
    disabled: !heldSku && !activeGesture,
    onClick: () => {
      if (typeof onStowToy === 'function') onStowToy();
    },
    dataset: { action: 'toy-stow' },
  }));

  if (equipment.wrist) {
    if (equipment.wrist === 'glow-bracelet') {
      propControls.appendChild(createButton(doc, {
        className: 'v7-exp-btn-chip',
        label: tr('挥手应援', 'Wave', t),
        onClick: () => {
          if (typeof onWave === 'function') onWave();
        },
        dataset: { action: 'toy-wave' },
      }));
    }
    propControls.appendChild(createButton(doc, {
      className: 'v7-exp-btn-chip',
      label: tr('卸下手腕', 'Unequip Wrist', t),
      onClick: () => {
        if (typeof onUnequipSlot === 'function') onUnequipSlot('wrist');
      },
      dataset: { action: 'toy-unequip', slot: 'wrist' },
    }));
  }

  if (equipment.head) {
    if (equipment.head === 'bouncing-duck-hat') {
      propControls.appendChild(createButton(doc, {
        className: 'v7-exp-btn-chip',
        label: tr('点头摇摆', 'Nod', t),
        onClick: () => {
          if (typeof onNod === 'function') onNod();
        },
        dataset: { action: 'toy-nod' },
      }));
    }
    propControls.appendChild(createButton(doc, {
      className: 'v7-exp-btn-chip',
      label: tr('卸下头饰', 'Unequip Head', t),
      onClick: () => {
        if (typeof onUnequipSlot === 'function') onUnequipSlot('head');
      },
      dataset: { action: 'toy-unequip', slot: 'head' },
    }));
  }

  propSection.appendChild(propControls);
  card.appendChild(propSection);

  // Section 2: Street Rhythm Tricks
  const trickSection = createEl(doc, 'div', 'v7-exp-section');
  trickSection.appendChild(createEl(doc, 'h4', 'v7-exp-section-title', tr('街头节拍套路（数字键 1–5）', 'Street Rhythm Tricks (Keys 1–5)', t)));

  const actionList = Array.isArray(actions) && actions.length > 0 ? actions : DEFAULT_STREET_TRICK_ACTIONS;
  const presetList = Array.isArray(presets) ? presets : [];

  if (trickActive) {
    const presetEn = trickState.presetId ? STREET_TRICK_PRESET_EN_META[trickState.presetId]?.name : null;
    const activeTitle = tr(trickState.presetName || '街头节拍', presetEn || trickState.presetName || 'Street Rhythm', t);
    const totalSteps = Number.isFinite(trickState.totalSteps) ? trickState.totalSteps : 0;
    const currentIdx = Number.isFinite(trickState.stepIndex) ? Math.min(trickState.stepIndex + 1, Math.max(1, totalSteps)) : 1;
    const expectedAction = trickState.currentStep?.action ?? null;
    const expectedKeyNum = expectedAction ? actionList.indexOf(expectedAction) + 1 : 0;

    const statusBox = createEl(doc, 'div', 'v7-exp-pis');
    statusBox.appendChild(createEl(
      doc,
      'p',
      'v7-exp-pis-zh',
      `${activeTitle} · ${currentIdx}/${totalSteps} · ${tr('连击', 'Streak', t)} ${trickState.streak ?? 0} · ${tr('得分', 'Score', t)} ${trickState.comboScore ?? 0}`,
    ));
    if (expectedAction) {
      const promptText = expectedKeyNum > 0
        ? `${tr('当前节拍动作', 'Next beat', t)}: [${expectedKeyNum}] ${resolveStreetActionLabel(expectedAction, t)}`
        : `${tr('当前节拍动作', 'Next beat', t)}: ${resolveStreetActionLabel(expectedAction, t)}`;
      statusBox.appendChild(createEl(doc, 'p', 'v7-exp-pis-en', promptText));
    }
    if (trickState.lastFeedback) {
      statusBox.appendChild(createEl(doc, 'p', 'v7-exp-item-meta', streetTrickFeedbackText(trickState.lastFeedback)));
    }
    trickSection.appendChild(statusBox);
  } else {
    if (trickState?.lastCompleted) {
      const done = trickState.lastCompleted;
      const summary = createEl(doc, 'div', 'v7-exp-meta-row');
      summary.appendChild(createEl(doc, 'span', '', tr('上次完成', 'Last run', t)));
      summary.appendChild(createEl(
        doc,
        'span',
        'v7-exp-meta-strong v7-exp-num',
        `${done.validHits}/${done.totalSteps} · ${tr('最高连击', 'Max streak', t)} ${done.maxStreak}`,
      ));
      trickSection.appendChild(summary);
    }

    if (presetList.length > 0) {
      const presetUl = createEl(doc, 'ul', 'v7-exp-list');
      for (const preset of presetList) {
        if (!preset || !preset.id) continue;
        const li = createEl(doc, 'li', 'v7-exp-item');
        const info = createEl(doc, 'div', 'v7-exp-item-info');
        const enPreset = STREET_TRICK_PRESET_EN_META[preset.id];
        info.appendChild(createEl(doc, 'span', 'v7-exp-item-name', tr(preset.name || preset.id, enPreset?.name || preset.id, t)));
        const stepCount = Array.isArray(preset.sequence) ? preset.sequence.length : 10;
        const bpmPart = Number.isFinite(preset.bpm) ? `${preset.bpm} BPM · ${stepCount}${tr('拍', ' beats', t)}` : `${stepCount}${tr('拍', ' beats', t)}`;
        const subText = tr(preset.subtitle || '', enPreset?.subtitle || preset.subtitle || '', t);
        info.appendChild(createEl(doc, 'span', 'v7-exp-item-meta', subText ? `${subText} · ${bpmPart}` : bpmPart));
        li.appendChild(info);

        li.appendChild(createButton(doc, {
          className: 'v7-exp-btn-primary',
          label: tr('开始节拍', 'Start', t),
          onClick: () => {
            if (typeof onStartTrick === 'function') onStartTrick(preset.id, preset);
          },
          dataset: { action: 'trick-start', presetId: preset.id },
        }));
        presetUl.appendChild(li);
      }
      trickSection.appendChild(presetUl);
    }
  }

  const expectedAction = trickActive ? (trickState.currentStep?.action ?? null) : null;
  const trickBtns = createEl(doc, 'div', 'v7-exp-actions');
  for (let i = 0; i < actionList.length; i += 1) {
    const act = actionList[i];
    const keyNum = i + 1;
    const isExpected = expectedAction === act;
    trickBtns.appendChild(createButton(doc, {
      className: isExpected ? 'v7-exp-btn-primary' : 'v7-exp-btn-chip',
      label: `${keyNum}. ${resolveStreetActionLabel(act, t)}`,
      disabled: !trickActive,
      onClick: () => {
        if (typeof onTrickInput === 'function') onTrickInput(act);
      },
      dataset: {
        action: 'trick-input',
        trickAction: act,
        keyHint: String(keyNum),
        active: isExpected ? 'true' : 'false',
      },
    }));
  }
  trickSection.appendChild(trickBtns);

  if (trickActive) {
    const cancelRow = createEl(doc, 'div', 'v7-exp-actions');
    cancelRow.appendChild(createButton(doc, {
      className: 'v7-exp-btn-secondary',
      label: tr('结束本轮', 'Cancel Trick', t),
      onClick: () => {
        if (typeof onCancelTrick === 'function') onCancelTrick();
      },
      dataset: { action: 'trick-cancel' },
    }));
    trickSection.appendChild(cancelRow);
  } else {
    trickSection.appendChild(createEl(
      doc,
      'p',
      'v7-exp-item-meta',
      tr('开始套路后可点击动作按钮或按数字键 1–5 踩拍。', 'Start a routine, then click buttons or press keys 1–5 on the beat.', t),
    ));
  }

  card.appendChild(trickSection);
  return card;
}
