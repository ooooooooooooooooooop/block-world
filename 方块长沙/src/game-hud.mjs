import {resolvePrimary} from './r17-primary-action.mjs';
import { getLocale, html, localizedPack, message, localizedText, preferredGuide, t, PROGRESS_KEY } from './i18n.mjs';
import {selectStreetLife} from './street-life-selector.mjs';
import {drawMapNavigation,mapProjection,visibleMapSegments} from './map-navigation.mjs';
import {ITINERARIES} from './itineraries.mjs';
import * as storyContent from './story-quests.mjs';
import {getActiveQuestSummary,NAMED_NPCS} from './story-quests.mjs';
import {COURT_PORTALS} from './wuyi-place.mjs';
import {COURT_TRANSIT} from './wuyi-transit.mjs';
import {canvasFont} from './typography.mjs';
import {COMPOUND_DRY_GROUND} from './scenic-compounds.mjs';
import {bearingTo,PHOTO_LOOKOUTS,playerDistrict} from './city-experience.mjs';
import {buildStampWallEntries,resolvePoiPostcard,resolvePoiSilhouette,resolvePoiStamp,stampDisplayName} from './poi-visuals.mjs';
import {guideSubjects} from './journey.mjs';
import {guideDurationSeconds,pickDefaultGuideChapter,resolvePoiGuideChapters} from './audio-guide-v2.mjs';
import {resolveNpcPortrait} from './city-stories.mjs';
import {centeredMapRect,drawMetroMarkers,layoutMetroMarkers} from './metro-map-layer.mjs';
import {mergeMiniPois,paintMiniIcon} from './r20-mini-icons.mjs';
import {SURFACE_METRO_EXITS} from './wuyi-metro-exits.mjs';
import { formatClockHour } from './time-of-day.mjs';
import {getFoodConsumeAction,NOODLE_STYLES} from './food-play.mjs';
import {canKeepCatch,RIVER_CATCH_POOL} from './river-play.mjs';
import {quoteCatch,quoteFishMarketV2} from './fish-market.mjs';
import {CURRENCY,FISHING_RODS,FISHING_BAITS,FISHING_ROD_RENTAL_SKU} from './economy-catalog.mjs';
import {DELIVERY_INTERACTION_ROUTES,explainDeliveryPricing,getDeliveryRoute,quoteDeliveryRoute,resolveDeliveryRouteForRun} from './delivery-routes.mjs';
import {NEAR_DIRECTION_DEADZONE_M} from './nearby-interaction.mjs';
import {formatEconomyError} from './economy-ui.mjs';
import {applyFishingFx,fishingFxState} from './fishing-meter-fx.mjs';
import {bearingTo as driverBearingTo} from './city-experience.mjs';
const $ = id => document.getElementById(id);

const FISHING_RARITY_LABELS = Object.freeze({
  common: '常见',
  uncommon: '少见',
  rare: '稀有',
});

const FISHING_ESCAPE_LINES = Object.freeze({
  'line-break': ['线绷断了', 'Line snapped'],
  'line-snap': ['线绷断了', 'Line snapped'],
  'hook-slip': ['线太松，鱼脱钩了', 'Slack line · hook slipped'],
  'missed-bite': ['浮漂回正，鱼跑了', 'Float upright · missed bite'],
});

function fishingGearLine() {
  const rent = FISHING_RODS[FISHING_ROD_RENTAL_SKU].price;
  const buy = FISHING_RODS['bamboo-rod'].price;
  const {price, unitsPerPurchase: count} = FISHING_BAITS['plain-bait-pack'];
  const each = (price / count).toFixed(2);
  return localizedPack(
    `标价 · 租竿 ${rent} 元/次或竹竿 ${buy} 元买断 · 普通饵 ${price} 元/${count} 份（折合 ${each} 元/份）· 租竿加整包共 ${rent + price} 元`,
    `List prices · Rent ${rent}/cast or own bamboo rod ${buy} · ${count} baits for ${price} (${each} each) · Rental + pack ${rent + price}`);
}

function fishingLineStatus(river) {
  const {tensionZone, surgeWarning} = fishingMeterState(river);
  const line = tensionZone === 'slack' ? localizedPack('线松 · 快脱钩了','Slack · hook slipping')
    : tensionZone === 'danger' ? localizedPack('线绷紧 · 快断了','Tight · near breaking')
      : localizedPack('线稳','Steady line');
  if (!surgeWarning) return line;
  const beat = river.hudCue.surgeBeat;
  const surge = beat === 'windup' ? localizedPack('鱼尾沉水','Tail dips')
    : beat === 'brace' ? localizedPack('竿梢下弯','Rod tip bends') : localizedPack('即将急冲','Surge imminent');
  return `⚠ ${surge} · ${line}`;
}

const clamp01 = value => (Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0);

export function formatCatchWeight(weightG) {
  if (!Number.isFinite(weightG) || weightG <= 0) return '';
  const grams = Math.round(weightG);
  const jin = (grams / 500).toFixed(2);
  return message`${grams}g（${jin}斤）`;
}

export function formatCaughtSummary(caught, quip = null) {
  if (!caught) return '';
  const parts = [localizedPack(caught.name, caught.nameEn)];
  const weightText = formatCatchWeight(caught.weightG);
  if (weightText) parts.push(weightText);
  if (caught.sizeTier === 'king') parts.push(localizedPack('鱼王','Record size'));
  if (caught.sizeTier === 'trophy') parts.push(localizedPack('大货','Trophy'));
  if (caught.rarity && Object.hasOwn(FISHING_RARITY_LABELS, caught.rarity)) {
    parts.push(t(FISHING_RARITY_LABELS[caught.rarity]));
  }
  const speciesId = caught.speciesId ?? caught.id;
  const fish = { speciesId, weightG: caught.weightG, lengthCm: caught.lengthCm };
  const price = caught.ruleVersion === 2 ? quoteFishMarketV2(fish) : quoteCatch(fish);
  if (price !== null) parts.push(message`参考价 ${price} ${CURRENCY.name}`);
  const note = quip ?? caught.quip ?? '';
  if (note) parts.push(t(note));
  return parts.filter(Boolean).join(' · ');
}

export function fishingMeterState(river) {
  const phase = river?.phase ?? 'idle';
  const rod = river?.rod ?? null;
  const showCharge = phase === 'charging';
  const showTension = phase === 'fighting';
  const showStamina = phase === 'fighting';
  const showBite = phase === 'biting' || phase === 'hooked';
  const charge = clamp01(rod?.charge ?? 0);
  const tension = clamp01(rod?.tension ?? 0.5);
  const safeMin = clamp01(rod?.safeMin ?? 0.28);
  const safeMax = clamp01(rod?.safeMax ?? 0.72);
  const stamina = clamp01(rod?.stamina ?? 1);
  const tensionZone = tension < safeMin ? 'slack' : tension > safeMax ? 'danger' : 'safe';
  return {
    visible: showCharge || showTension || showStamina || showBite,
    phase,
    showCharge,
    showBite,
    charge,
    showTension,
    tension,
    safeMin,
    safeMax,
    tensionZone,
    showStamina,
    stamina,
    ...(river?.ruleVersion === 2 && { surgeWarning: showTension && river.hudCue?.telegraph === 'surge-incoming' }),
  };
}

function setMeterPercent(el, prop, fraction) {
  if (!el) return;
  const pct = `${(clamp01(fraction) * 100).toFixed(1)}%`;
  if (el.style) el.style[prop] = pct;
}

const idleMeters = new WeakSet();
export function updateFishingMeter(doc, river) {
  const meter = doc?.getElementById?.('fishing-meter');
  if (!meter) return null;
  const state = fishingMeterState(river);
  // Apply the inactive transition once, including clearing the last bite FX.
  if (river == null && meter.hidden && idleMeters.has(meter)) return state;
  if (river == null) idleMeters.add(meter);
  else idleMeters.delete(meter);
  const reducedMotion = Boolean(
    doc?.documentElement?.dataset?.reducedMotion === 'true'
    || globalThis?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  );
  const fx = fishingFxState(state, {
    reducedMotion,
    catchWeightG: state.phase === 'caught' ? river?.catch?.weightG : undefined,
  });
  meter.hidden = !(state.visible || fx.biteFlash);
  if (meter.dataset) meter.dataset.phase = state.phase;
  applyFishingFx(meter, fx, { reducedMotion, haptics: Boolean(river?.haptics) });

  const chargeRow = doc.getElementById?.('fishing-charge');
  if (chargeRow) {
    chargeRow.hidden = !state.showCharge;
    if (chargeRow.dataset) chargeRow.dataset.value = state.charge.toFixed(3);
    if (chargeRow.style?.setProperty) chargeRow.style.setProperty('--meter-value', `${(state.charge * 100).toFixed(1)}%`);
    const track = chargeRow.querySelector?.('[role="progressbar"]');
    track?.setAttribute?.('aria-valuenow', String(Math.round(state.charge * 100)));
    setMeterPercent(chargeRow.querySelector?.('[data-meter-fill="charge"]'), 'width', state.charge);
  }

  const tensionRow = doc.getElementById?.('fishing-tension');
  if (tensionRow) {
    tensionRow.hidden = !state.showTension;
    if (tensionRow.dataset) {
      tensionRow.dataset.value = state.tension.toFixed(3);
      tensionRow.dataset.zone = state.tensionZone;
      tensionRow.dataset.safeMin = state.safeMin.toFixed(3);
      tensionRow.dataset.safeMax = state.safeMax.toFixed(3);
    }
    if (tensionRow.style?.setProperty) {
      tensionRow.style.setProperty('--meter-value', `${(state.tension * 100).toFixed(1)}%`);
      tensionRow.style.setProperty('--safe-min', `${(state.safeMin * 100).toFixed(1)}%`);
      tensionRow.style.setProperty('--safe-max', `${(state.safeMax * 100).toFixed(1)}%`);
    }
    const track = tensionRow.querySelector?.('[role="progressbar"]');
    track?.setAttribute?.('aria-valuenow', String(Math.round(state.tension * 100)));
    const safeZone = tensionRow.querySelector?.('[data-safe-zone]');
    if (safeZone?.style) {
      safeZone.style.left = `${(state.safeMin * 100).toFixed(1)}%`;
      safeZone.style.width = `${(Math.max(0, state.safeMax - state.safeMin) * 100).toFixed(1)}%`;
    }
    setMeterPercent(tensionRow.querySelector?.('[data-meter-fill="tension"]'), 'width', state.tension);
    setMeterPercent(tensionRow.querySelector?.('[data-meter-needle="tension"]'), 'left', state.tension);
  }

  const staminaRow = doc.getElementById?.('fishing-stamina');
  if (staminaRow) {
    staminaRow.hidden = !state.showStamina;
    if (staminaRow.dataset) staminaRow.dataset.value = state.stamina.toFixed(3);
    if (staminaRow.style?.setProperty) staminaRow.style.setProperty('--meter-value', `${(state.stamina * 100).toFixed(1)}%`);
    const track = staminaRow.querySelector?.('[role="progressbar"]');
    track?.setAttribute?.('aria-valuenow', String(Math.round(state.stamina * 100)));
    setMeterPercent(staminaRow.querySelector?.('[data-meter-fill="stamina"]'), 'width', state.stamina);
  }

  return state;
}

function applyButtonProps(doc, button, item) {
  if (button.dataset) {
    button.dataset.streetAction = item.action;
    if (item.value) button.dataset.value = item.value;
    else delete button.dataset.value;
    if (item.holdAction) button.dataset.holdAction = item.holdAction;
    else delete button.dataset.holdAction;
    if (item.releaseAction) button.dataset.releaseAction = item.releaseAction;
    else delete button.dataset.releaseAction;
  }
  if (item.pressed !== undefined) button.setAttribute?.('aria-pressed', item.pressed ? 'true' : 'false');
  else button.removeAttribute?.('aria-pressed');
  if (item.key) button.setAttribute?.('aria-keyshortcuts', 'E');
  else button.removeAttribute?.('aria-keyshortcuts');

  const labelEl = button.querySelector?.('[data-button-label]');
  const hasLabelEl = Boolean(labelEl);
  const hasKbd = Boolean(button.querySelector?.('kbd'));
  if (hasLabelEl && hasKbd === Boolean(item.key)) {
    if (labelEl.textContent !== item.label) labelEl.textContent = item.label;
  } else if (typeof doc?.createElement === 'function' && typeof button.replaceChildren === 'function') {
    const nodes = [];
    if (item.key) {
      const hint = doc.createElement('kbd');
      hint.textContent = 'E';
      nodes.push(hint);
    }
    const span = doc.createElement('span');
    if (span.dataset) span.dataset.buttonLabel = '';
    span.textContent = item.label;
    nodes.push(span);
    button.replaceChildren(...nodes);
  } else {
    button.textContent = item.label;
  }
}

// The live street controls and the fishing HUD share this bar. In browsers
// without CSS anchors, measure only after layout or a change of viewport.
export function observeActionClearance(doc) {
  const view = doc?.defaultView;
  const bar = doc?.getElementById('street-life-bar');
  if (!bar || !view?.ResizeObserver || view.CSS?.supports('bottom', 'anchor(--street-actions top)')) return;
  const style = doc.documentElement.style;
  const update = () => {
    const rect = bar.getBoundingClientRect();
    if (!rect.height || bar.hidden) {
      style.removeProperty('--hud-action-clearance');
      return;
    }
    const clearance = Math.max(168, Math.ceil(view.innerHeight - rect.top) + 10);
    style.setProperty('--hud-action-clearance', clearance + 'px');
  };
  const observer = new view.ResizeObserver(update);
  observer.observe(bar, { box: 'border-box' });
  // Shortcut visibility moves the bar without changing its own size.
  const shortcuts = doc.getElementById('r13-keys');
  if (shortcuts) observer.observe(shortcuts);
  view.addEventListener('resize', update);
  return () => {
    observer.disconnect();
    view.removeEventListener('resize', update);
    style.removeProperty('--hud-action-clearance');
  };
}

export function syncFishingHud(doc, state) {
  const bar = doc?.getElementById?.('street-life-bar');
  if (!bar) return null;
  const controls = streetPlayControls(state ?? {});
  const meter = updateFishingMeter(doc, state?.spot?.interactionKind === 'river-fishing' ? state.river : null);
  const hasVisible = Boolean(controls.buttons.length || controls.line || meter?.visible);
  const legacyLayout = !doc.defaultView?.ResizeObserver;
  const barH = legacyLayout && hasVisible
    ? Math.max(0, Math.round(bar.getBoundingClientRect?.().height ?? bar.offsetHeight ?? 0))
    : 0;
  bar.hidden = !hasVisible;

  const lineEl = doc.getElementById?.('street-life-line');
  if (lineEl) {
    lineEl.hidden = !controls.line;
    if (lineEl.textContent !== controls.line) lineEl.textContent = controls.line;
  }

  const actionsEl = doc.getElementById?.('street-life-actions');
  let primarySeen = false;
  const normalizedButtons = controls.buttons.map(item => {
    if (item.key && !primarySeen) {
      primarySeen = true;
      return item;
    }
    if (item.key) return { ...item, key: false };
    return item;
  });
  if (actionsEl) {
    const existing = Array.from(actionsEl.children ?? []);
    const sameShape = existing.length === normalizedButtons.length
      && normalizedButtons.every((item, index) => (
        existing[index]?.dataset?.streetAction === item.action
        && (existing[index]?.dataset?.value ?? '') === (item.value ?? '')
      ));
    if (sameShape) {
      normalizedButtons.forEach((item, index) => applyButtonProps(doc, existing[index], item));
    } else if (typeof doc.createElement === 'function' && typeof actionsEl.replaceChildren === 'function') {
      const nextButtons = normalizedButtons.map(item => {
        const button = doc.createElement('button');
        button.type = 'button';
        applyButtonProps(doc, button, item);
        return button;
      });
      actionsEl.replaceChildren(...nextButtons);
    }
  }
  const rootStyle = doc.documentElement?.style;
  if (legacyLayout && typeof rootStyle?.setProperty === 'function') {
    if (hasVisible) {
      rootStyle.setProperty('--hud-action-clearance', `${Math.max(168, barH + 108)}px`);
    } else if (typeof rootStyle.removeProperty === 'function') {
      rootStyle.removeProperty('--hud-action-clearance');
    } else {
      rootStyle.setProperty('--hud-action-clearance', '168px');
    }
  }
  return { ...controls, buttons: normalizedButtons, meter };
}

export function taxiRideControls(ride){
  const empty={line:'',buttons:[]};
  if(!ride)return empty;
  const button=(action,label,key=false)=>({action,label:t(label),key});
  const errors={
    INSUFFICIENT_FUNDS:'余额不足，无法支付车费。',
    insufficient_funds:'余额不足，无法支付车费。',
    TAXI_HAIL_ROAD_REQUIRED:'请在可接驾的主路或街道旁呼叫巡游出租车。',
    INVALID_TAXI_ROUTE:'未找到可通车的路线，请换一个上下车地点。',
    TAXI_WALK_REQUIRED:'请先下车，再呼叫出租车。',
  };
  if(ride.error)return {line:errors[ride.error]?t(errors[ride.error]):formatEconomyError(ride.error),
    buttons:ride.settlement?[button('taxi-retry','重试支付')]:[]};
  if(ride.status==='planning')return {...empty,line:t('正在规划接驾路线')};
  if(ride.status==='dispatching'||ride.status==='arriving'){
    return {line:t(ride.status==='dispatching'?'正在派车':'司机正在前往接驾点'),
      buttons:[button('taxi-cancel','取消叫车')]};
  }
  if(ride.status==='boarding'){
    return {line:t('车辆已到达'),buttons:[button('taxi-board','上车',true),button('taxi-cancel','取消叫车')]};
  }
  if(ride.status==='settled')return {...empty,line:message`已支付车费 ${ride.fareYuan} 长沙币`};
  if(ride.status==='unpaid')return {line:t('有一笔车费待支付'),buttons:[button('taxi-retry','重试支付')]};
  if(ride.settlement)return {...empty,line:t('正在结算车费')};
  if(ride.status!=='riding')return empty;
  const fare=message`计价器 · ${ride.distanceKm.toFixed(2)} km · ${ride.fareYuan} 长沙币`;
  return {line:ride.pullingOver?`${fare} · ${t('正在靠边停车')}`:fare,
    buttons:ride.pullingOver?[]:[button('taxi-exit','路边下车',true)]};
}

export function resolveCounterRelativeDirection(counterDirection, headingYaw = NaN) {
  if (typeof counterDirection === 'string') {
    const trimmed = counterDirection.trim();
    if (!trimmed || /\[object\s+[^\]]+\]/i.test(trimmed)) return '';
    return t(trimmed);
  }
  if (!counterDirection || typeof counterDirection !== 'object') return '';
  let dx = NaN;
  let dz = NaN;
  if (Number.isFinite(counterDirection.x) && Number.isFinite(counterDirection.z)
      && Math.hypot(counterDirection.x, counterDirection.z) > 1e-5) {
    dx = counterDirection.x;
    dz = counterDirection.z;
  } else if (Number.isFinite(counterDirection.yaw)) {
    dx = Math.sin(counterDirection.yaw);
    dz = -Math.cos(counterDirection.yaw);
  } else {
    return '';
  }
  if (!Number.isFinite(headingYaw)) return '';
  const fx = Math.sin(headingYaw);
  const fz = -Math.cos(headingYaw);
  const rx = Math.cos(headingYaw);
  const rz = Math.sin(headingYaw);
  const forward = dx * fx + dz * fz;
  const right = dx * rx + dz * rz;
  const angle = Math.atan2(right, forward);
  if (Math.abs(angle) <= Math.PI / 4) return t('前方');
  if (angle > Math.PI / 4 && angle < (3 * Math.PI) / 4) return t('右侧');
  if (angle < -Math.PI / 4 && angle > -(3 * Math.PI) / 4) return t('左侧');
  return t('后方');
}

export function streetPlayControls(state){
  const buttons=[];
  const add=(action,label,options={})=>buttons.push({action,label,...options});
  const stop=label=>add('exit',t(label));
  let line=localizedText(state.line);
  const {spot,candidate,food,river,held,order,toy}=state;
  if(state.venue&&(state.venue.inside||state.venue.visible!==false)){
    const {venue,inside,station,atExit,counterHint,counterDistance,counterDirection,allowIndependentExit,exitButtonVisible,conflictActions}=state.venue;
    line=t(venue.name);
    if(!inside)add('venue-enter',t('进店'),{key:true,value:venue.portalId});
    else{
      const isTeaCounterVenue=Boolean(venue?.kind==='tea'||venue?.archetypeId==='shop-milktea-bar');
      if(station){
        const isLobbyStation=station.id==='concierge'||station.id==='directory';
        const serviceLabel=station.id==='pickup'
          ? t('取餐')
          : isLobbyStation
            ? localizedPack('前台指引','Lobby Directory')
            : (isTeaCounterVenue?localizedPack('点单','Order'):t('柜台服务'));
        add('venue-service',serviceLabel,{key:true,value:station.id});
      }
      // Natural walk-out through the doorway is primary; show an exit button only for explicit fallback cases.
      // Tri-state: false suppresses exit button, true forces fallback exit button, undefined preserves legacy contract.
      const showVenueExit=exitButtonVisible===true
        || (exitButtonVisible===undefined && (atExit||allowIndependentExit===true));
      if(showVenueExit){
        add('venue-exit',t('出门'),{key:!station,value:venue?.portalId});
      }
      if(Array.isArray(conflictActions)){
        for(const alt of conflictActions){
          if(!alt?.action||buttons.some(b=>b.action===alt.action&&(b.value??'')===(alt.value??'')))continue;
          add(alt.action,t(alt.label||alt.action),{key:false,value:alt.value});
        }
      }
      const resolvedDist=Number.isFinite(counterDistance)
        ? counterDistance
        : (Number.isFinite(counterDirection?.distance)?counterDirection.distance:NaN);
      if(!station&&(counterHint===true||Number.isFinite(resolvedDist))){
        const headingYaw=Number.isFinite(state?.yaw)
          ? state.yaw
          : (Number.isFinite(state.venue?.yaw)?state.venue.yaw:(Number.isFinite(state.venue?.position?.yaw)?state.venue.position.yaw:NaN));
        const dirPrefix=resolveCounterRelativeDirection(counterDirection,headingYaw);
        const distPart=Number.isFinite(resolvedDist)&&resolvedDist>0
          ? ` · ${localizedPack(`约 ${Math.max(1,Math.round(resolvedDist))} 米`,`~${Math.max(1,Math.round(resolvedDist))} m`)}`
          : '';
        if(getLocale()==='en'){
          line=isTeaCounterVenue
            ? `${dirPrefix?`${dirPrefix} tea counter`:'Tea counter'}${distPart} · Walk closer to order`
            : `${dirPrefix?`${dirPrefix} service counter`:'Service counter'}${distPart} · Walk closer`;
        }else{
          line=isTeaCounterVenue
            ? `${dirPrefix}茶饮柜台${distPart} · 靠近点单`
            : `${dirPrefix}服务柜台${distPart} · 靠近办理`;
        }
      }else if(!station&&!atExit){
        line='';
      }
    }
    const primary=resolvePrimary(state.interactionFrame??state);
    for(const button of buttons){
      button.key=button.action===primary.action && (primary.value==null||primary.value===button.value);
      if(button.key)button.targetId=primary.targetId;
    }
    return {line,buttons};
  }
  if(spot){
    if(spot.interactionKind==='river-bench'){
      line=t(river?.bench?.line??'');
      add('interact',t('起身'),{key:true});
    }else if(spot.interactionKind==='river-fishing'){
      const phase=river?.phase??'idle';
      const caught=river?.catch??river?.held;
      if(phase==='caught'||(phase==='idle'&&river?.held)){
        line=formatCaughtSummary(caught,river.quip);
        if(canKeepCatch(caught))add('keep',t('收入鱼篓'),{key:true});
        if(!river.held)add('hold',t('举起来'));
        add('release',t('放回湘江'));
      }else if(phase==='charging'){
        line=t('蓄力中，松开甩竿。');
        add('cast',t('松开抛竿'),{key:true,pressed:true,holdAction:'charge-start',releaseAction:'cast'});
      }else if(phase==='casting'){
        line=t('甩竿中…');
      }else if(phase==='waiting'){
        line=localizedPack('浮漂随江水轻晃','Float drifting');
      }else if(phase==='biting'){
        line=localizedPack('浮漂沉了！','Float submerged!');
        add('hook',t('提竿！'),{key:true});
      }else if(phase==='fighting'){
        line=fishingLineStatus(river);
        add('reel',t('按住收线'),{key:true,holdAction:'reel-start',releaseAction:'reel-stop'});
      }else if(phase==='escaped'){
        line=localizedPack(...(FISHING_ESCAPE_LINES[river?.escapeReason]??['鱼跑了','Fish escaped']));
        add('cast',t('再甩一竿'),{key:true,holdAction:'charge-start',releaseAction:'cast'});
      }else{
        line=river?.quip?t(river.quip):fishingGearLine();
        add('cast',t('蓄力抛竿'),{key:true,holdAction:'charge-start',releaseAction:'cast'});
      }
      stop('收竿');
    }else if(spot.kind==='tea'){
      add('interact',t('端杯热茶'),{key:true});
      stop('离开');
    }else if(order?.phase==='cooking'){
      if(order.interactionKind==='food-noodles'){
        for(const option of NOODLE_STYLES)add('noodles',localizedPack(option.labelZh,option.labelEn),{value:option.id,pressed:order.noodleStyle===option.id});
      }
      for(const choice of food?.choices??[])add('select',localizedPack(choice.labelZh,choice.labelEn),
        {value:choice.id,pressed:(order.selections??[]).includes(choice.id)});
      add('plate',t('端碗'),{key:true});
      stop('取消接单');
    }else if(order?.phase==='ready'){
      add('deliver',t('交付'),{key:true});
      stop('取消接单');
    }else{
      if(food?.phase==='idle'){
        for(const option of NOODLE_STYLES)add('noodles',localizedPack(option.labelZh,option.labelEn),{value:option.id});
        add('accept-order',t('接单'));
      }else if(food?.phase==='frying'||food?.phase==='boiling'){
        line=t(food.phase==='frying'?'油锅滋滋响…':'米粉在汤里翻滚…');
      }else{
        for(const choice of food?.choices??[])add('select',localizedPack(choice.labelZh,choice.labelEn),
          {value:choice.id,pressed:(food?.selections??[]).includes(choice.id)});
        add('interact',t('端碗'),{key:true});
      }
      stop('收摊');
    }
  }else{
    if(candidate){
      if(candidate.interactionKind==='river-fishing'&&!line)line=fishingGearLine();
      const kind=candidate.interactionKind??candidate.kind;
      const labels={'food-stinky-tofu':'炸臭豆腐','food-noodles':'嗦碗粉',
        'river-fishing':'湘江垂钓','river-bench':'坐下'};
      const name=candidate.label||candidate.name;
      if(candidate.id&&['tea-kiosk','tea','food-milk-tea','tea-shop','milk-tea','wuyi-tea'].includes(kind)){
        const shop=name||(candidate.id==='wuyi-tea'?'湘韵茶铺':'茶饮柜台');
        add('tea-menu',t(shop)+' · '+localizedPack('点单','Order'),{key:true,value:candidate.id});
      }else{
        const label=Object.hasOwn(labels,kind)?labels[kind]:name||'街头互动';
        add('interact',t(label),{key:true,...(candidate.vehicleKind?{value:candidate.id}:{})});
      }
      if(['food-stinky-tofu','food-noodles'].includes(kind)&&(!order||order.phase==='idle')){
        add('accept-order',t('接单'));
      }
    }
    if(order?.phase==='ready'){
      add('deliver',t('交付'),{key:!candidate});
    }
    if(held){
      const heldFood=food?.held??(held.kind==='food'?held:null);
      if(held.kind==='food'){
        const consumeAction=getFoodConsumeAction(heldFood);
        add('bite',localizedPack(consumeAction.zh,consumeAction.en),{key:!buttons.some(button=>button.key)});
      }
      if(held.kind==='food'||held.kind==='tea'||held.kind==='drink'||held.giftable)add('share',t('递给旁人'));
      if(held.kind==='toy'||held.usable)add('use-toy',t('使用玩具'));
      add('stow',t('收起手持物'));
    }
    if(toy&&!buttons.some(button=>button.action==='use-toy')){
      add('use-toy',t('使用玩具'));
    }
  }
  return {buttons,line};
}
const escape = text => String(text??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const subjectName = s => ({'527545451':t('长沙国金中心 T2'),'527545453':t('长沙国金中心 T1')}[s.key?.replace(/^osm:(?:way\/)?/,'')] || s.name);
const formatDistance = m => m<1000?message`${Math.round(m)} 米`:message`${(m/1000).toFixed(1)} 公里`;
const passageEntry=COURT_PORTALS.find(portal=>portal.id==='6C');
const hall=COURT_TRANSIT.paths.find(path=>path.spaceId==='wuyi-station-ne');
const foyer=COURT_TRANSIT.paths.find(path=>path.spaceId==='wuyi-portal-6D');
const passagePath=[
  [passageEntry.connectorEndX+.4,passageEntry.joinZ],[hall.points[0][0],passageEntry.joinZ],
  ...hall.points,...foyer.points.slice(1,-1),
];
const reversePassagePath=[...passagePath].reverse();
const streetLookout=PHOTO_LOOKOUTS.find(goal=>goal.id==='photo:heiwado').observationWorld;

function nextPassagePoint(state,points){
  let next=1,nearest=Infinity;
  for(let i=1;i<points.length;i++){
    const [x,z]=points[i-1], [endX,endZ]=points[i], dx=endX-x,dz=endZ-z;
    const projection=Math.max(0,Math.min(1,((state.x-x)*dx+(state.z-z)*dz)/(dx*dx+dz*dz)));
    const distance=Math.hypot(state.x-x-projection*dx,state.z-z-projection*dz);
    if(distance<=nearest){nearest=distance;next=i;}
  }
  if(next<points.length-1&&Math.hypot(state.x-points[next][0],state.z-points[next][1])<.6)next++;
  const [x,z]=points[next];
  return {x,z};
}

export function storyObjective(journey,state) {
  if(!journey?.getQuest)return null;
  const summary=getActiveQuestSummary(journey,getLocale());
  if(!summary)return null;
  const quest=journey.getQuest(summary.id);
  let world=summary.anchor, target=summary.npcName;
  if(summary.phase==='awaiting-photo'){
    world=streetLookout;target=t('平和堂取景点');
  }else if(summary.npcId==='chen'&&!quest.crossedPassage){
    if(!quest.passageStart){
      world=passageEntry;target=t('下沉广场 6C 门厅');
    }else{
      const reverse=quest.passageStart.space==='wuyi-portal-6D';
      world=nextPassagePoint(state,reverse?reversePassagePath:passagePath);
      target=quest.visitedHall
        ? reverse?t('下沉广场 6C 门厅'):localizedText({zh:'6D 门厅',en:'6D foyer'})
        : t('五一广场站公共连接');
    }
  }
  const bearing=bearingTo(state,world);
  return {...summary,...bearing,world,target,waypoint:`${target} · ${t(bearing.label)} · ${formatDistance(bearing.distance)}`};
}

const cityChapters={
  'orange-isle':["沿洲头的步道，看看江水如何把楼、树和人的倒影连在一起。","到了望江亭，回头才看清这一程一直有江水作伴。",["从拱极楼前出发，让楼影给这一卷开头。","在江神庙外停步，听水声绕过树梢。","沿海关公廨外的游道，找一扇朝江的窗。","走到正门，再回望刚刚走过的洲岸。","美孚洋行外，老墙的颜色在江光里浅了一层。","走到洲中段，换一边听风。","在唐生智公馆外，把树荫留进画面。","经过都市圈展示馆，隔江辨认城市的轮廓。","走到非遗馆前，想一想哪门手艺值得带回家讲。","站在青年雕塑前，留一点天空给仰望的人。","望江亭外，把最后一阵江风也记下来。"]],
  'yuelu-mountain':["从书院门口入山，让桥影和亭檐带路。","到麓山寺外，山脚的书声仿佛还在树间。",["从书院门前起步，收一笔门楣的线条。","风雩亭前停一停，看看石桥下的光。","连桥把博物馆和园路接在一幅画里。","爱晚亭的檐角，从枝叶间露出一小截。","沿麓山寺东侧慢行，把最后一段留给山风。"]],
  'yanghu-wetland':["从园路走向湖岸，沿着水鸟眼里的天际线散步。","绕到湖的另一边，白鹭塔成了给来路定位的记号。",["在南侧园路放慢脚步，等水面从草叶间露出来。","西南湖岸的波纹，把天光分成细细的亮线。","在前场回望白鹭塔，塔影和湖岸各占半幅。","走上东岸步桥，看桥栏的影子落进水里。","东北侧桥上再看一眼，记住今天的水色。"]],
  'houhu-art-park':["从东岸进来，把后湖当作一册打开的写生簿。","过了云裳桥，翻到写生簿最后一页，湖面还在换颜色。",["东岸小路走近水边，先给湖面留出空白。","艺术中心外，试着用几根直线勾出墙面。","贴着东侧湖岸走，把倒影当成第二幅画。","在云裳桥东北端，看岸线怎样折进桥影。","到了西南岛岸，转身给来时的桥留个侧影。"]],
  'old-town':[
    '从潮宗街的巷口出发，沿老街追一盏收摊后还亮着的灯。',
    '走到天心阁回望，来时那几条小巷已经连成了一幅老城夜图。',
    ['顺着潮宗街的石板路，听老城开场。','太平街拐角，铺面和门楣把街景收进窄窄一框。','走到贾谊故居，热闹的街里多了一处可以停步的院落。','到了坡子街，脚步慢下来，闻闻食摊飘来的香。','都正街的屋檐把视线引向下一段窄巷。','站到天心阁下，回想路上那盏没熄的灯。'],
  ],
  'xiangjiang-night':[
    '沿江往南走，看看灯是怎样一盏一盏交给湘江的。',
    '回头看，江阁与岸线的灯影已经在水上连成一条光带。',
    ['从航务局旧址起步，把江岸当作取景框的一边。','走到杜甫江阁，抬头看看屋檐外那一段江面。','在风光带贴着江走，让两岸灯影进入同一个画面。','橘子洲到了，江水从两边绕过脚下。'],
  ],
  'yanghu-houhu-ride':[
    '从湿地的风里出发，沿途把水、建筑和画室收进一趟骑行。',
    '从洋湖的水生植物到后湖的画室，这一路有四种看长沙的方式。',
    ['先在洋湖水边骑一段，记下路边的风声。','到影像艺术馆停一停，换一个角度看建筑的边线。','美术馆临水的一面，把天空和湖色一起借进来。','抵达后湖，把脚步留给巷里的画室。'],
  ],
  'xiangjiang-culture':[
    '从博物馆出发，隔江接上橘子洲和岳麓书院。三站各留一段自己的见闻。',
    '从博物馆、江心到书院，长沙的几段故事在这条路上接了起来。',
    ['先在博物馆门前停步，想一件最想看的藏品。','到橘子洲望向两岸，听江声接过上一站的故事。','走到岳麓书院，把最后一页留给院门里的书声。'],
  ],
};
const chapterByStop=new Map(ITINERARIES.flatMap(trip=>
  trip.stops.map((stop,index)=>[stop.key,cityChapters[trip.id][2][index]])));

export function itineraryChapter(id,stopKey) {
  const chapter=Object.hasOwn(cityChapters,id)?cityChapters[id]:null;
  return {intro:t(chapter?.[0]??'按顺序前往这条路线上的各站。'),
    ending:t(chapter?.[1]??'已到达最后一站，路线已记入星城手账。'),
    reflection:t(chapterByStop.get(stopKey)??'')};
}

export function itineraryFinale(receipt,data,scores) {
  if(receipt.kind!=='itinerary')return null;
  const trip=ITINERARIES.find(item=>item.id===receipt.id);
  if(!trip)return null;
  const stars=Math.max(0,...[...scores].map(shot=>shot.stars));
  const distance=formatDistance((data.distance??0)+(data.distanceRidden??0));
  const named=Object.keys(NAMED_NPCS).filter(id=>data.npcMemory?.[id]?.met).length;
  const cityCover={'old-town':'cs-a-2025-0251','xiangjiang-night':'cs-prd-8fd28c3acb',
    'yanghu-houhu-ride':'cs-a-2025-0068','xiangjiang-culture':'cs-a-2025-0023'}[trip.id];
  const cover=cityCover?`/assets/ui/postcards/${cityCover}.webp`:`/assets/ui/banners/${trip.id}.webp`;
  return {title:t(trip.title),cover,ending:itineraryChapter(trip.id).ending,stats:[
    message`累计出行里程 ${distance}`,
    message`路线到达 ${trip.stops.length}/${trip.stops.length} 站`,
    stars?message`最高照片评分 ${'★'.repeat(stars)}`:t('尚无摄影评分'),
    message`已遇具名街坊 ${named}/${Object.keys(NAMED_NPCS).length} 位`,
  ]};
}

const weatherName = weather => t({clear:'晴天',mist:'薄雾',rain:'小雨'}[weather] ?? '晴天');

export function formatTimeOfDayCopy(hour, locale = getLocale()) {
  const isEn = String(locale).startsWith('en');
  const h = Number.isFinite(hour) ? ((hour % 24) + 24) % 24 : 12;
  if (h >= 5 && h < 9.5) return isEn ? 'Morning light' : '晨光';
  if (h >= 9.5 && h < 16.5) return isEn ? 'Daylight' : '日光';
  if (h >= 16.5 && h < 19.5) return isEn ? 'Dusk' : '暮色';
  return isEn ? 'Night' : '夜色';
}

export function replaceMorningLightCopy(text, hour, locale = getLocale()) {
  if (typeof text !== 'string' || !text) return '';
  const band = formatTimeOfDayCopy(hour, locale);
  return text.replace(/晨光/g, band).replace(/\bMorning light\b/gi, band);
}

export function createClockMinuteSubscription() {
  let lastMinuteKey = null;
  let lastSnapshot = null;
  const listeners = new Set();

  function publish(clock) {
    const hour = Number.isFinite(clock?.hour) ? ((clock.hour % 24) + 24) % 24 : null;
    const minuteOfDay = hour !== null ? Math.floor(hour * 60 + 1e-6) : null;
    const weather = clock?.weather ?? 'clear';
    const key = `${minuteOfDay ?? 'none'}|${weather}|${clock?.phase ?? ''}|${clock?.time ?? ''}`;
    const formatted = hour !== null ? formatClockHour(hour) : '';
    const snapshot = Object.freeze({
      hour,
      minuteOfDay,
      formatted,
      weather,
      phase: clock?.phase ?? '',
      time: clock?.time ?? 'day',
      lightCopy: formatTimeOfDayCopy(hour ?? 12),
    });
    if (key === lastMinuteKey && lastSnapshot) return { changed: false, snapshot: lastSnapshot };
    lastMinuteKey = key;
    lastSnapshot = snapshot;
    for (const listener of listeners) {
      try { listener(snapshot); } catch {}
    }
    return { changed: true, snapshot };
  }

  return {
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      if (lastSnapshot) {
        try { listener(lastSnapshot); } catch {}
      }
      return () => { listeners.delete(listener); };
    },
    publish,
    getSnapshot: () => lastSnapshot,
  };
}

export function syncOverlayLocationCapsule(doc, overlayActive) {
  const hide = Boolean(overlayActive);
  for (const id of ['topbar', 'arrival-banner', 'building-plate']) {
    const el = doc?.getElementById?.(id);
    if (!el?.dataset) continue;
    if (hide) {
      el.dataset.overlayHidden = 'true';
      el.setAttribute?.('aria-hidden', 'true');
    } else if (el.dataset.overlayHidden === 'true') {
      delete el.dataset.overlayHidden;
      el.removeAttribute?.('aria-hidden');
    }
  }
}

export function deduplicateFriendsEntries(doc) {
  if (!doc?.querySelectorAll) return 0;
  const entries = [...doc.querySelectorAll('[data-life-entry="friends"], #friends-button')];
  const unique = [...new Set(entries)];
  if (unique.length <= 1) return 0;
  let hiddenCount = 0;
  for (let i = 1; i < unique.length; i += 1) {
    unique[i].hidden = true;
    if (unique[i].dataset) unique[i].dataset.dedupedEntry = 'true';
    hiddenCount += 1;
  }
  return hiddenCount;
}

export function ensureWalkHintDismissible(doc) {
  const hint = doc?.getElementById?.('walk-hint');
  if (!hint) return false;
  if (hint.dataset?.dismissed === 'true') {
    hint.hidden = true;
    return true;
  }
  if (!hint.querySelector?.('[data-dismiss-walk-hint]') && typeof doc.createElement === 'function') {
    const btn = doc.createElement('button');
    btn.type = 'button';
    btn.className = 'walk-hint-close';
    btn.dataset.dismissWalkHint = 'true';
    btn.setAttribute('aria-label', t('关闭快捷键提示'));
    btn.textContent = '×';
    btn.onclick = () => {
      if (hint.dataset) hint.dataset.dismissed = 'true';
      hint.hidden = true;
    };
    hint.append?.(btn);
  }
  return true;
}

export function syncPhoneMovementPauseHint(doc, phoneOpen) {
  const shell = doc?.getElementById?.('smartphone-shell');
  if (!shell) return null;
  let hint = shell.querySelector?.('[data-phone-pause-hint]');
  if (!hint && typeof doc.createElement === 'function') {
    hint = doc.createElement('p');
    hint.className = 'phone-pause-hint';
    hint.dataset.phonePauseHint = 'true';
    hint.setAttribute('role', 'note');
    const screen = shell.querySelector?.('.phone-screen') ?? shell;
    const status = screen.querySelector?.('.phone-status');
    if (status?.insertAdjacentElement) status.insertAdjacentElement('afterend', hint);
    else screen.prepend?.(hint);
  }
  if (hint) {
    hint.hidden = !phoneOpen;
    const text = localizedPack('打开手机时已暂停移动 · 关闭后继续', 'Movement paused while phone is open');
    if (hint.textContent !== text) hint.textContent = text;
  }
  return hint ?? null;
}

export function formatDistrictAndBuildingLabel({ place = null, arrivals = null, nearest = null, nearestPoi = null, nearbyBuilding = null, districtName = '' } = {}) {
  if (place?.name) {
    return `${t(place.name)}${place.level ? ' · ' + t(place.level) : ''}`;
  }
  const cleanDistrict = typeof districtName === 'string' && districtName.trim() ? districtName.trim() : '';
  const cleanBuilding = typeof nearbyBuilding?.name === 'string' && nearbyBuilding.name.trim()
    ? nearbyBuilding.name.trim()
    : (typeof nearbyBuilding?.title === 'string' && nearbyBuilding.title.trim() ? nearbyBuilding.title.trim() : '');
  if (cleanDistrict && cleanBuilding && cleanBuilding !== cleanDistrict) {
    return `${t(cleanDistrict)} · ${t(cleanBuilding)}`;
  }
  if (arrivals?.length) return t(arrivals[0].name);
  if (nearest && nearestPoi?.distance < 350) {
    if (cleanBuilding && cleanBuilding !== nearest.name) {
      return `${t(nearest.name)} · ${t(cleanBuilding)}`;
    }
    return message`${nearest.name}附近`;
  }
  if (cleanDistrict) return t(cleanDistrict);
  return t('长沙街头');
}

const BRAND_CATEGORY_SUGGESTIONS = Object.freeze([
  Object.freeze({ pattern: /茶颜|霸王茶姬|喜茶|奈雪|古茗|蜜雪|瑞幸|星巴克|柠季|茶百道|一点点|奶茶|鲜茶|果茶|咖啡|starbucks|luckin|heytea|chagee|sexytea/i, category: 'food', query: '茶饮', labelZh: '茶饮', labelEn: 'Tea & Drinks' }),
  Object.freeze({ pattern: /笨萝卜|费大厨|文和友|黑色经典|罗记|臭豆腐|糖油粑粑|小龙虾|烧烤|炸串|夜宵/i, category: 'food', query: '小吃', labelZh: '小吃夜市', labelEn: 'Snacks & Night Market' }),
  Object.freeze({ pattern: /粉|面|嗦粉|公交新村|周记|夏记|杨裕兴|玉楼东|米粉/i, category: 'food', query: '米粉', labelZh: '长沙米粉', labelEn: 'Rice Noodles' }),
  Object.freeze({ pattern: /地铁|号线|轻轨|磁浮|metro|subway|line\s*[1-6]/i, category: 'transit', query: '地铁', labelZh: '地铁出入口', labelEn: 'Metro Exits' }),
]);

export function suggestCategoryForBrandQuery(query = '') {
  const q = String(query ?? '').trim();
  if (!q) return null;
  for (const rule of BRAND_CATEGORY_SUGGESTIONS) {
    if (rule.pattern.test(q)) {
      return Object.freeze({
        category: rule.category,
        suggestedQuery: rule.query,
        label: localizedPack(rule.labelZh, rule.labelEn),
      });
    }
  }
  return null;
}

const MAJOR_TAXI_HUB_PATTERNS = Object.freeze([
  /坡子街/,
  /五一广场/,
  /橘子洲/,
  /岳麓书院/,
  /杜甫江阁/,
  /太平(?:老)?街/,
]);

export function buildTaxiDestinationList({
  start = null,
  route = null,
  pois = [],
  minNearbyMeters = 120,
  maxServiceMeters = 4200,
  maxNearby = 12,
  query = '',
} = {}) {
  const safePois = Array.isArray(pois) ? pois : [];
  const hasStart = Number.isFinite(start?.x) && Number.isFinite(start?.z);
  const distOf = (world) => (hasStart && Number.isFinite(world?.x) && Number.isFinite(world?.z)
    ? Math.hypot(world.x - start.x, world.z - start.z)
    : 0);
  const byId = new Map();
  const addItem = (item, source) => {
    if (!item?.world || !Number.isFinite(item.world.x) || !Number.isFinite(item.world.z)) return;
    const id = String(item.id ?? `${source}:${item.name ?? Math.round(item.world.x)}`);
    if (byId.has(id)) return;
    const distanceMeters = distOf(item.world);
    const outOfServiceRange = distanceMeters > maxServiceMeters;
    byId.set(id, Object.freeze({
      id,
      name: item.name ?? '地图目的地',
      district: item.district ?? '',
      world: Object.freeze({ x: item.world.x, y: Number.isFinite(item.world.y) ? item.world.y : 0, z: item.world.z }),
      source,
      distanceMeters,
      outOfServiceRange,
      outOfRangeReason: outOfServiceRange
        ? localizedPack(`超出当前打车服务范围（约 ${(distanceMeters / 1000).toFixed(1)} 公里 > ${(maxServiceMeters / 1000).toFixed(1)} 公里）`, `Outside taxi service range (~${(distanceMeters / 1000).toFixed(1)} km)`)
        : '',
    }));
  };

  const mappedWorld = route?.destination?.world ?? route?.requestPoi?.world;
  if (mappedWorld) {
    addItem({
      id: route?.requestPoi?.id ?? route?.poiId ?? 'map-target',
      name: route?.requestPoi?.name ?? '地图目的地',
      district: route?.requestPoi?.district ?? '',
      world: mappedWorld,
    }, 'map-target');
  }

  const trimmedQuery = String(query ?? '').trim().toLowerCase();
  if (trimmedQuery) {
    const matched = safePois
      .filter(p => p?.world && [p.name, p.district, p.category, ...(p.aliases ?? [])]
        .filter(Boolean).some(v => String(v).toLowerCase().includes(trimmedQuery)))
      .sort((a, b) => distOf(a.world) - distOf(b.world))
      .slice(0, 20);
    for (const poi of matched) addItem(poi, 'search');
    return [...byId.values()];
  }

  // Merge major commercial hubs & districts so key destinations (坡子街/橘子洲/岳麓书院/五一广场) are always selectable.
  for (const pattern of MAJOR_TAXI_HUB_PATTERNS) {
    const hub = safePois.find(p => p?.world && pattern.test(String(p.name ?? '')));
    if (hub) addItem(hub, 'major-hub');
  }

  // Merge nearby POIs within [minNearbyMeters, maxServiceMeters], capped at maxNearby.
  const nearby = safePois
    .filter(p => p?.world && distOf(p.world) > minNearbyMeters && distOf(p.world) < maxServiceMeters)
    .sort((a, b) => distOf(a.world) - distOf(b.world))
    .slice(0, maxNearby);
  for (const poi of nearby) addItem(poi, 'nearby');

  return [...byId.values()];
}

export function evaluateTaxiPreflight({
  position = null,
  originSnapshot = null,
  destination = null,
  pickupRoute = undefined,
  rideRoute = undefined,
  balance = null,
  estimatedFare = null,
  quoteVersion = 0,
  expectedQuoteVersion = quoteVersion,
  checking = false,
  mobilityMode = 'walk',
  maxServiceMeters = 4200,
  hasPendingReceipt = false,
} = {}) {
  if (quoteVersion !== expectedQuoteVersion) {
    return Object.freeze({ status: 'stale', label: '已过期', canRequest: false, discard: true, code: 'TAXI_STALE_QUOTE', reason: '报价版本已更新' });
  }
  if (position && originSnapshot
      && Number.isFinite(position.x) && Number.isFinite(originSnapshot.x)
      && (Math.hypot(position.x - originSnapshot.x, (position.z ?? 0) - (originSnapshot.z ?? 0)) > 4
        || Math.abs((position.y ?? 0) - (originSnapshot.y ?? 0)) > 1)) {
    return Object.freeze({ status: 'stale', label: '位置已变', canRequest: false, discard: true, code: 'TAXI_ORIGIN_MOVED', reason: '位置已变化，丢弃旧预检结果' });
  }
  if (checking) {
    return Object.freeze({ status: 'checking', label: '检查中', canRequest: false, discard: false, code: null, reason: '正在检查接驾道路与路线…' });
  }
  if (mobilityMode !== 'walk') {
    return Object.freeze({ status: 'pickup-unavailable', label: '不可接驾', canRequest: false, discard: false, code: 'TAXI_WALK_REQUIRED', reason: '请先下车再呼叫出租车。' });
  }
  if (hasPendingReceipt) {
    return Object.freeze({ status: 'pickup-unavailable', label: '不可接驾', canRequest: false, discard: false, code: 'TAXI_UNPAID_RECEIPT', reason: '有一笔车费待支付。' });
  }
  if (!destination?.world || !Number.isFinite(destination.world.x) || !Number.isFinite(destination.world.z)) {
    return Object.freeze({ status: 'unreachable', label: '不可达', canRequest: false, discard: false, code: 'INVALID_TAXI_ROUTE', reason: '请选择有效目的地。' });
  }
  if (position && Number.isFinite(position.x) && Number.isFinite(position.z)) {
    const dist = Math.hypot(destination.world.x - position.x, destination.world.z - position.z);
    if (dist > maxServiceMeters) {
      return Object.freeze({ status: 'unreachable', label: '不可达', canRequest: false, discard: false, code: 'TAXI_OUT_OF_RANGE', reason: '目的地超出打车服务范围。' });
    }
  }
  if (pickupRoute === null) {
    return Object.freeze({ status: 'pickup-unavailable', label: '不可接驾', canRequest: false, discard: false, code: 'TAXI_HAIL_ROAD_REQUIRED', reason: '当前位置不在可接驾道路旁，请移步至主路旁。' });
  }
  if (rideRoute === null) {
    return Object.freeze({ status: 'unreachable', label: '不可达', canRequest: false, discard: false, code: 'INVALID_TAXI_ROUTE', reason: '未找到可通车的路线。' });
  }
  if (Number.isFinite(balance) && Number.isFinite(estimatedFare) && balance < estimatedFare) {
    return Object.freeze({
      status: 'insufficient-funds',
      label: '余额不足',
      canRequest: false,
      discard: false,
      code: 'INSUFFICIENT_FUNDS',
      deficit: estimatedFare - balance,
      reason: `余额不足，还差 ${estimatedFare - balance} 长沙币。`,
    });
  }
  return Object.freeze({ status: 'ready', label: '可叫', canRequest: true, discard: false, code: null, reason: '' });
}

export function createDeliveryRunCleaner() {
  const settledRunIds = new Set();
  return {
    tryClaimSettlement(runId) {
      if (!runId) return false;
      const key = String(runId);
      if (settledRunIds.has(key)) return false;
      settledRunIds.add(key);
      return true;
    },
    hasSettled(runId) {
      return Boolean(runId && settledRunIds.has(String(runId)));
    },
    cleanupRun(runId, { ok = true, clearRoute, clearBlocked, clearFeedback, resetTaxiDefault, activeRouteRunId = null, taxiDefaultRunId = null } = {}) {
      const key = runId ? String(runId) : null;
      const cleaned = {
        runId: key,
        ok: ok !== false,
        routeCleared: false,
        blockedCleared: false,
        feedbackCleared: false,
        taxiDefaultReset: false,
      };
      if (ok === false) {
        return Object.freeze(cleaned);
      }
      if (!key || !activeRouteRunId || String(activeRouteRunId) === key) {
        clearRoute?.();
        cleaned.routeCleared = true;
      }
      clearBlocked?.(key);
      cleaned.blockedCleared = true;
      clearFeedback?.(key);
      cleaned.feedbackCleared = true;
      if (!key || !taxiDefaultRunId || String(taxiDefaultRunId) === key) {
        resetTaxiDefault?.(key);
        cleaned.taxiDefaultReset = true;
      }
      return Object.freeze(cleaned);
    },
  };
}

export function formatWorldTimeText(stateOrClock) {
  const clock = stateOrClock?.clock ?? stateOrClock;
  const timeText = Number.isFinite(clock?.hour) && clock.phase
    ? `${formatClockHour(clock.hour)} · ${t(clock.phase)}`
    : ({ day: t('白天'), sunset: t('黄昏'), night: t('夜晚') }[stateOrClock?.time ?? clock?.time] || t('白天'));
  if (clock?.kind === 'realtime') return timeText;
  return `${timeText} · ${weatherName(stateOrClock?.weather ?? clock?.weather)}`;
}

const phonePanelButtons = {
  'car-dealer':'shop-button', wallet:'wallet-button', garage:'inventory-button',
  map:'map-button', friends:'friends-button', bag:'inventory-button',
  album:'album-button', settings:'settings-button',
};

export function driverJobLine(job,position){
  if(!job)return '';
  if(job.status==='paid'){
    const {fareYuan,rating,ratingReasons}=job.settlement;
    const reasons=ratingReasons.map(reason=>{
      const brakes=/^急刹 (\d+) 次$/.exec(reason);
      return brakes?message`急刹 ${Number(brakes[1])} 次`:t(reason);
    }).join(' · ');
    return `${t('车费毛收入')} +${fareYuan} ${t(CURRENCY.name)} · ${t('乘客评价')} ${rating}/5 · ${reasons}`;
  }
  if(['arrived','settling'].includes(job.status))return t('乘客已下车，正在结算车费。');
  if(!['pickup','onboard','driving'].includes(job.status)||!position)return '';
  const target=job.status==='pickup'?job.order.pickup:job.order.destination;
  const {distance,label}=driverBearingTo(position,target);
  const instruction=t(job.status==='pickup'?'前往上车点':'送乘客到目的地');
  return `${instruction} · ${t(label)} ${Math.round(distance)} m`;
}

const ACTIVE_PHONE_BINDINGS = new WeakMap();

function bindPhone(listeners, refreshDelivery) {
  const shell = $('smartphone-shell');
  if (typeof shell?.showModal !== 'function') return;
  ACTIVE_PHONE_BINDINGS.get(shell)?.abort();
  const phoneController = new AbortController();
  ACTIVE_PHONE_BINDINGS.set(shell, phoneController);
  listeners?.signal?.addEventListener?.('abort', () => {
    if (ACTIVE_PHONE_BINDINGS.get(shell) === phoneController) {
      ACTIVE_PHONE_BINDINGS.delete(shell);
    }
    phoneController.abort();
  }, { once: true });
  const toggle = $('phone-toggle'), home = $('phone-home'), view = $('phone-app-view');
  const title = $('phone-app-title'), content = $('phone-app-content'), board = $('delivery-board');
  const deliveryParent = board.parentElement, deliveryNext = board.nextElementSibling;
  const options = {signal:phoneController.signal};

  function placePhoneDelivery(target) {
    if (target) target.replaceChildren(board);
    else if (shell.contains(board)) {
      deliveryParent.insertBefore(board, deliveryNext);
    } else return;
    refreshDelivery();
  }
  function showHome() {
    placePhoneDelivery(null);
    content.replaceChildren();
    view.hidden = true;
    home.hidden = false;
  }
  let openedViaKeyboardNav = false;
  let pointerOnToggle = false;
  let lastShortcutOpenAt = -Infinity;
  toggle.addEventListener('pointerdown', () => { pointerOnToggle = true; }, options);
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('keydown', event => {
      if (event.code === 'KeyU' && !event.repeat && !shell.open && !event.ctrlKey && !event.altKey && !event.metaKey && !event.isComposing) {
        lastShortcutOpenAt = Date.now();
      }
    }, { ...options, capture: true });
  }
  function resetPhone() {
    toggle.setAttribute('aria-expanded', 'false');
    if (!view.hidden) showHome();
    if (!openedViaKeyboardNav) {
      if (document.activeElement === toggle) toggle.blur?.();
      const canvas = $('game-canvas') ?? document.querySelector?.('canvas');
      if (canvas && typeof canvas.focus === 'function' && document.activeElement !== canvas) {
        canvas.focus({ preventScroll: true });
      }
    }
    openedViaKeyboardNav = false;
    pointerOnToggle = false;
    phoneActive = false;
  }
  let phoneActive = false;
  let phoneHistoryToken = null;
  let phoneHistoryPopping = false;
  let phoneCloseQueued = false;
  function hasOwnHistoryMarker() {
    if (typeof window === 'undefined' || !window.history || !phoneHistoryToken) return false;
    const st = window.history.state;
    return Boolean(st && typeof st === 'object' && st.__blockworldPhone === true && st.__blockworldPhoneToken === phoneHistoryToken);
  }
  function pushPhoneHistory() {
    if (typeof window === 'undefined' || typeof window.history?.pushState !== 'function') return;
    if (phoneHistoryToken || phoneHistoryPopping) return;
    const token = `phone-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const prev = (window.history.state && typeof window.history.state === 'object') ? window.history.state : {};
    const url = window.location?.href ?? '';
    window.history.pushState({ ...prev, __blockworldPhone: true, __blockworldPhoneToken: token }, '', url);
    phoneHistoryToken = token;
  }
  function popPhoneHistoryIfTop() {
    if (!hasOwnHistoryMarker() || phoneHistoryPopping) {
      phoneHistoryToken = null;
      return;
    }
    phoneHistoryPopping = true;
    try { window.__blockworldPhoneHistoryPopping = true; } catch {}
    phoneHistoryToken = null;
    try {
      window.history.back();
    } catch {
      phoneHistoryPopping = false;
      try { window.__blockworldPhoneHistoryPopping = false; } catch {}
    }
  }
  function closePhone({ fromPopState = false } = {}) {
    if (phoneCloseQueued) return;
    phoneCloseQueued = true;
    try {
      if (shell.open) shell.close();
      if (phoneActive) resetPhone();
      if (fromPopState) {
        phoneHistoryToken = null;
      } else {
        popPhoneHistoryIfTop();
      }
    } finally {
      phoneCloseQueued = false;
    }
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('popstate', event => {
      if (phoneHistoryPopping) {
        phoneHistoryPopping = false;
        try { window.__blockworldPhoneHistoryPopping = false; } catch {}
        try { event.__blockworldPhoneHandled = true; } catch {}
        event.stopImmediatePropagation?.();
        event.stopPropagation?.();
        event.preventDefault?.();
        return;
      }
      if (!phoneActive && !shell.open) return;
      try { event.__blockworldPhoneHandled = true; } catch {}
      event.stopImmediatePropagation?.();
      event.stopPropagation?.();
      event.preventDefault?.();
      closePhone({ fromPopState: true });
    }, { ...options, capture: true });
  }
  toggle.addEventListener('click', event => {
    if (shell.open) return;
    const viaShortcut = Date.now() - lastShortcutOpenAt < 250;
    openedViaKeyboardNav = !pointerOnToggle && !viaShortcut && event.detail === 0 && document.activeElement === toggle;
    pointerOnToggle = false;
    phoneActive = true;
    if (document.pointerLockElement) document.exitPointerLock();
    shell.showModal();
    toggle.setAttribute('aria-expanded', 'true');
    pushPhoneHistory();
  }, options);
  shell.addEventListener('close', () => {
    if (!shell.open && phoneActive) {
      resetPhone();
      popPhoneHistoryIfTop();
    }
  }, options);
  shell.addEventListener('cancel', event => {
    event.preventDefault?.();
    closePhone();
  }, options);
  $('phone-close-button')?.addEventListener('click', () => {
    closePhone();
  }, options);
  shell.addEventListener('click', event => {
    if (event.target === shell) closePhone();
    const button = event.target.closest('[data-phone-app]');
    if (!button) return;
    const appId = button.dataset.phoneApp;
    if (!shell.dispatchEvent(new CustomEvent('phone-app-open', {
      bubbles:true, cancelable:true, detail:{appId, closePhone, content},
    }))) return;
    const panelButton = phonePanelButtons[appId] && $(phonePanelButtons[appId]);
    if (panelButton) {
      closePhone();
      panelButton.click();
    } else if (appId === 'delivery') {
      home.hidden = true;
      view.hidden = false;
      title.textContent = button.lastElementChild.textContent;
      placePhoneDelivery(content);
      title.focus();
    }
  }, options);
  $('phone-back-button')?.addEventListener('click', () => {
    if (view.hidden) return;
    showHome();
    home.querySelector('button')?.focus();
  }, options);
  $('phone-home-button').addEventListener('click', () => {
    if (view.hidden) closePhone();
    else {
      showHome();
      home.querySelector('button').focus();
    }
  }, options);
  shell.addEventListener('keydown', event => {
    const target = event.target;
    const isEditable = target?.isContentEditable || target?.matches?.('input, textarea, select, [contenteditable="true"], [contenteditable=""]');
    if (!isEditable && !event.isComposing && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey && !event.repeat && (event.code === 'KeyU' || event.code === 'KeyO')) {
      return;
    }
    event.stopPropagation();
  }, options);
  return { closePhone, placePhoneDelivery };
}

// The phone map mirrors the existing live map, including the route and floor layer.
export function paintPhoneMap(target, source = $('mini-map')) {
  if (!target || !source?.width || !source.height) return;
  if (target.width !== source.width) target.width = source.width;
  if (target.height !== source.height) target.height = source.height;
  target.getContext('2d')?.drawImage(source, 0, 0);
}

export function classifyPostcardSeries(visuals, postcardOrId) {
  const id = typeof postcardOrId === 'string' ? postcardOrId : postcardOrId?.id;
  if (!id) return 'watercolor';
  if (resolvePoiStamp(visuals, id)) return 'pixel';
  return /^(?:cs-|photo:)/.test(id) ? 'pixel' : 'watercolor';
}

export function postcardSeriesLabel(series) {
  return series === 'pixel' ? t('像素手账') : t('风貌手绘');
}

export function stampNameMarkup(name, { breakLines = false } = {}) {
  const parts=stampDisplayName(t(name));
  return parts.length<=1?escape(parts[0]??''):
    parts.map(part=>`<span class="stamp-name-part">${escape(part)}</span>`).join(breakLines?'<br>':'<wbr>');
}

export function routeProgressText({remainingMeters,estimatedSeconds,phase,stopReason,canComplete=false}) {
  if(canComplete)return t('已抵达交货点，按 E 或点击交货即可结算。');
  const remaining=phase==='arrived'?t('已走完路线'):message`剩余 ${formatDistance(remainingMeters)} · 约 ${Math.max(1,Math.ceil(estimatedSeconds/60))} 分钟步行`;
  if(!stopReason)return remaining;
  const next={
    'chunk-loading':'等前方地图加载后继续。',
    'chunk-unavailable':'等地图恢复后再试。',
    'vehicle-collision':'等车辆通过后继续。',
    'route-level-mismatch':'沿楼梯或通道到达对应楼层，再重新规划。',
    'route-start-off-road':'走到附近道路后，取消当前路线并重新规划。',
  }[stopReason.code];
  return next
    ? `${remaining}\n${t(stopReason.message || '路线暂时受阻。')} ${t(next)}`
    : `${remaining}\n${t('路线暂时受阻。')}`;
}

export function layoutNextStop(route, stop, active, project, size, protectedRects) {
  const key=stop?.key??stop?.id, destination=route?.destination?.world;
  if(!key||!active||active.paused||active.receipts?.[key]||
     active.order[active.index]!==key||route?.reachable!==true||
     (route.itineraryStopKey??route.stopKey??route.stopId)!==key||
     ![destination?.x,destination?.z].every(Number.isFinite))return null;
  const [x,y]=project(destination.x,destination.z);
  if(x<0||y<0||x>size||y>size){
    const center=size/2,dx=x-center,dy=y-center;
    // Allow clearance for the arrow outline, north mark and scale at corners.
    const t=(center-30)/Math.max(Math.abs(dx),Math.abs(dy));
    return {x:center+dx*t,y:center+dy*t,angle:Math.atan2(dy,dx),label:message`下一站 · ${stop.name}`};
  }
  const clearance=11, clamp=value=>Math.max(clearance,Math.min(size-clearance,value));
  const xs=[clamp(x)],ys=[clamp(y)];
  for(const rect of protectedRects){
    xs.push(clamp(rect.x-clearance),clamp(rect.x+rect.width+clearance));
    ys.push(clamp(rect.y-clearance),clamp(rect.y+rect.height+clearance));
  }
  let marker=null,distance=Infinity;
  for(const cx of xs)for(const cy of ys){
    const offset=Math.hypot(cx-x,cy-y);
    if(offset>=distance||protectedRects.some(r=>cx>r.x-clearance&&cx<r.x+r.width+clearance&&
       cy>r.y-clearance&&cy<r.y+r.height+clearance))continue;
    marker={x:cx,y:cy,angle:null,label:''};distance=offset;
  }
  return marker;
}

export function updateNextStopLabel(element, marker) {
  const label=marker?.label??'';
  if(element.hidden!==!label)element.hidden=!label;
  if(element.textContent!==label)element.textContent=label;
}

function drawNextStop(c, marker) {
  c.save();c.translate(marker.x,marker.y);c.beginPath();
  if(marker.angle===null)c.arc(0,0,7,0,Math.PI*2);
  else {
    c.rotate(marker.angle);
    c.moveTo(9,0);c.lineTo(-6,-6);c.lineTo(-3,0);c.lineTo(-6,6);c.closePath();
    c.fillStyle='#741996';c.fill();
  }
  c.lineJoin='round';c.lineWidth=5;c.strokeStyle='#fff5fd';c.stroke();
  c.lineWidth=2.5;c.strokeStyle='#741996';c.stroke();c.restore();
}

export const MAP_MIN_SCALE = 0.0002;
export const MAP_MAX_SCALE = 3;
export const MAP_PLACE_CLUSTER_SCALE = .04;

// 地图显式传入 underground。省略地图上下文的旧调用保留一位小数公里。
export function formatMapScaleText(scale, barPx = 80, options = {}) {
  const safeScale = Number.isFinite(scale) && scale > 0 ? scale : MAP_MIN_SCALE;
  const distance = barPx / safeScale;
  const meters = Number.isFinite(distance) ? distance : 80 / MAP_MIN_SCALE;
  const roundedMeters = Math.max(1, Math.round(meters));
  if (options.underground || (Object.hasOwn(options, 'underground') && meters < 1000)) return `${roundedMeters} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function collectUndergroundBounds(underground) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  const include = (p) => {
    const x = Array.isArray(p) ? p[0] : p?.x;
    const z = Array.isArray(p) ? p[1] : p?.z;
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  };
  for (const passage of underground?.passages ?? []) {
    for (const p of passage.polygon ?? []) include(p);
    for (const p of passage.points ?? []) include(p);
  }
  const exitPoints = [];
  for (const exit of underground?.exits ?? []) {
    const pt = exit?.point;
    if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.z)) continue;
    include(pt);
    exitPoints.push(pt);
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, maxX, minZ, maxZ, exitPoints };
}

export function undergroundBadgeText(underground) {
  if(!underground?.level)return '';
  if(underground.level==='sunken')return t('下沉层');
  if(underground.level==='stairs')return t('地下通道');
  const active=underground.passages?.find(p=>p.id===underground.spaceId);
  if(active?.sourceFloor==='B1')return t('地下 · B1');
  if(active?.sourceFloor==='G2')return t('地下 · G2');
  return t('地下 · B1/G2');
}

function undergroundBadgeCandidates(underground) {
  const full=undergroundBadgeText(underground);
  if(!full)return [];
  const list=[full];
  const push=text=>{if(text&&!list.includes(text))list.push(text);};
  if(underground.level==='sunken'){
    push(getLocale()==='en'?'Sunk':'下沉');
  }else if(underground.level==='stairs'){
    push(getLocale()==='en'?'Stairs':'通道');
    push('UG');
  }else{
    const active=underground.passages?.find(p=>p.id===underground.spaceId);
    const levelStr=String(underground.level??'');
    const floor=active?.sourceFloor==='B1'||active?.sourceFloor==='G2'
      ? active.sourceFloor
      : (/\b(B1|G2)\b/i.test(levelStr)?levelStr.match(/\b(B1|G2)\b/i)[1].toUpperCase():'');
    if(floor){
      push(floor);
    }else{
      push('B1/G2');
      push('G2');
    }
  }
  return list;
}

export function computeUndergroundMapView(underground, width = 800, height = 500, { minScale = MAP_MIN_SCALE, maxScale = MAP_MAX_SCALE, padding = 72 } = {}) {
  if(!underground?.level||!underground.passages?.length)return null;
  const bounds=collectUndergroundBounds(underground);
  if(!bounds)return null;
  const {minX,maxX,minZ,maxZ}=bounds;
  const w=Number.isFinite(width)&&width>0?width:800;
  const h=Number.isFinite(height)&&height>0?height:500;
  const spanX=Math.max(12,maxX-minX);
  const spanZ=Math.max(12,maxZ-minZ);
  const usableW=Math.max(80,w-padding*2);
  const usableH=Math.max(80,h-padding*2);
  const fitScale=Math.min(usableW/spanX,usableH/spanZ)*0.85;
  const scale=Math.max(minScale,Math.min(maxScale,fitScale));
  return {cx:(minX+maxX)/2,cz:(minZ+maxZ)/2,scale};
}

export function isUndergroundMapActive(underground) {
  return Boolean(underground?.level && underground.passages?.length);
}

export function computeMinimapScale(size, underground = null) {
  const s = Number.isFinite(size) && size > 0 ? size : 196;
  const surfaceScale = s / 440;
  if (!isUndergroundMapActive(underground)) return surfaceScale;
  const bounds = collectUndergroundBounds(underground);
  const span = bounds ? Math.max(12, bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) : 34;
  const fitScale = (s * 0.48) / span;
  const exitPoints = bounds?.exitPoints ?? [];
  let minExitDist = Infinity;
  for (let i = 0; i < exitPoints.length; i += 1) {
    for (let j = i + 1; j < exitPoints.length; j += 1) {
      const d = Math.hypot(exitPoints[j].x - exitPoints[i].x, exitPoints[j].z - exitPoints[i].z);
      if (d > 1e-3 && d < minExitDist) minExitDist = d;
    }
  }
  const exitScale = Number.isFinite(minExitDist) ? 9 / minExitDist : 0;
  const maxScale = s <= 100 ? 2.4 : 3.2;
  return Math.max(surfaceScale, Math.min(maxScale, Math.max(fitScale, exitScale)));
}

// Bounds, not a centre test: a long building may cross the entire viewport
// with every vertex outside it. The source rings are immutable per map revision.
export function buildingIntersectsMinimap(polygon,cx,cz,radius,cache){
  if(!polygon?.length)return false;
  let bounds=cache.get(polygon);
  if(!bounds){
    let minX=Infinity,minZ=Infinity,maxX=-Infinity,maxZ=-Infinity;
    for(const p of polygon){
      const x=p[0]??p.x,z=p[1]??p.z;
      minX=Math.min(minX,x);maxX=Math.max(maxX,x);
      minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);
    }
    bounds={minX,minZ,maxX,maxZ};
    cache.set(polygon,bounds);
  }
  return bounds.maxX>=cx-radius&&bounds.minX<=cx+radius&&bounds.maxZ>=cz-radius&&bounds.minZ<=cz+radius;
}

export function computeMinimapView(size, state, underground = null) {
  const s = Number.isFinite(size) && size > 0 ? size : 196;
  const active = isUndergroundMapActive(underground);
  const scale = computeMinimapScale(s, active ? underground : null);
  const fallbackX = Number.isFinite(state?.x) ? state.x : 0;
  const fallbackZ = Number.isFinite(state?.z) ? state.z : 0;
  if (!active) return { cx: fallbackX, cz: fallbackZ, scale };
  const bounds = collectUndergroundBounds(underground);
  if (!bounds) return { cx: fallbackX, cz: fallbackZ, scale };
  return { cx: (bounds.minX + bounds.maxX) / 2, cz: (bounds.minZ + bounds.maxZ) / 2, scale };
}

function computeMinimapScaleBar(size, scale, undergroundActive) {
  if (!undergroundActive) {
    return {
      label: t('100米'),
      x: size - 57,
      y: size - 17,
      width: 50,
      height: 11,
      centered: false,
    };
  }
  const targetW = size <= 100 ? 36 : 50;
  const minW = 28;
  const maxW = Math.max(minW, size - 16);
  const candidates = [5, 10, 15, 20, 25, 30, 40, 50, 100];
  let bestMeters = null;
  let bestDiff = Infinity;
  for (const m of candidates) {
    const w = Math.round(m * scale);
    if (w < minW || w > maxW) continue;
    const diff = Math.abs(w - targetW);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestMeters = m;
    }
  }
  const meters = bestMeters ?? Math.max(1, Math.round(targetW / scale));
  const width = Math.max(minW, Math.min(maxW, Math.round(meters * scale)));
  const padRight = size <= 100 ? 4 : 6;
  const x = Math.max(4, size - width - padRight);
  return {
    label: formatDistance(meters),
    x,
    y: size - 17,
    width: Math.min(width, size - x - 2),
    height: 11,
    centered: true,
  };
}

export function createUndergroundMapFocusState() {
  let autoFocused = false;
  let savedSurfaceView = null;
  const cloneView = (view) => (
    view && Number.isFinite(view.cx) && Number.isFinite(view.cz) && Number.isFinite(view.scale)
      ? { cx: view.cx, cz: view.cz, scale: view.scale }
      : null
  );
  const consumeSurfaceView = () => {
    const restored = savedSurfaceView;
    savedSurfaceView = null;
    return restored ? { ...restored } : null;
  };
  return {
    sync(underground, targetView = null) {
      if (!isUndergroundMapActive(underground)) {
        autoFocused = false;
        const restored = consumeSurfaceView();
        if (restored && targetView) {
          targetView.cx = restored.cx;
          targetView.cz = restored.cz;
          targetView.scale = restored.scale;
        }
        return restored;
      }
      return null;
    },
    shouldAutoFocus(underground) {
      if (!isUndergroundMapActive(underground)) {
        autoFocused = false;
        return false;
      }
      return !autoFocused;
    },
    markFocused(surfaceView = null) {
      if (!savedSurfaceView) savedSurfaceView = cloneView(surfaceView);
      autoFocused = true;
    },
    hasSavedSurfaceView() {
      return Boolean(savedSurfaceView);
    },
    isAutoFocused() {
      return autoFocused;
    },
    reset() {
      autoFocused = false;
      savedSurfaceView = null;
    },
  };
}

function rectsOverlap(a, b, pad = 0) {
  return a.x-pad<b.x+b.width&&b.x-pad<a.x+a.width&&a.y-pad<b.y+b.height&&b.y-pad<a.y+a.height;
}

export function layoutMapPlaces(places,{project,width,height,scale,selectedId,protectedRects=[]}) {
  const markers=[];
  for(const place of places){
    if(place.id===selectedId||!place.world)continue;
    const [x,y]=project(place.world.x,place.world.z);
    if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>width||y>height)continue;
    const group=scale<MAP_PLACE_CLUSTER_SCALE&&markers.find(marker=>Math.hypot(x-marker.x,y-marker.y)<20);
    if(group)group.places.push(place);
    else markers.push({x,y,places:[place]});
  }
  const occupied=[...protectedRects];
  return markers.flatMap(marker=>{
    const radius=marker.places.length>1?12:7;
    for(const [dx,dy] of [[0,0],[0,-24],[24,0],[0,24],[-24,0],[24,-24],[24,24],[-24,24],[-24,-24],[0,-48],[48,0],[0,48],[-48,0]]){
      const rect=centeredMapRect(marker.x+dx,marker.y+dy,radius*2,radius*2);
      if(occupied.some(other=>rectsOverlap(rect,other,1)))continue;
      if((dx||dy)&&(rect.x<0||rect.y<0||rect.x+rect.width>width||rect.y+rect.height>height))continue;
      occupied.push(rect);
      return [{...marker,rect,radius}];
    }
    return [];
  });
}

export function pickMapMarker(markers,x,y) {
  return markers.find(({rect})=>x>=rect.x&&y>=rect.y&&x<=rect.x+rect.width&&y<=rect.y+rect.height);
}

function rectEdgePoint(rect, tx, ty) {
  const cx=rect.x+rect.width/2,cy=rect.y+rect.height/2,dx=tx-cx,dy=ty-cy;
  if(Math.hypot(dx,dy)<1e-6)return [cx,cy];
  const scale=1/Math.max(Math.abs(dx)/(rect.width/2),Math.abs(dy)/(rect.height/2));
  return scale>=1?[tx,ty]:[cx+dx*scale,cy+dy*scale];
}

function undergroundBadgeAvoidRects(underground, width) {
  if(!Number.isFinite(width))return [];
  const badge=measureUndergroundMapBadge(null,underground,{width,y:5});
  if(!badge)return [];
  const rects=[{x:badge.x,y:Math.max(0,badge.y-1),width:badge.width,height:badge.height+2}];
  if(width>=320)rects.push({x:10,y:10,width:badge.width+6,height:20});
  return rects;
}

export function layoutUndergroundExitLabels(exits, {project,width,height,protectedRects=[],margin=2,gap=3}={}) {
  const items=[];
  for(const exit of exits??[]){
    if(!exit?.point||!Number.isFinite(exit.point.x)||!Number.isFinite(exit.point.z))continue;
    const [ex,ey]=project(exit.point.x,exit.point.z);
    if(ex<-16||ey<-16||ex>width+16||ey>height+16)continue;
    const label=String(exit.label??exit.id??'');
    items.push({id:exit.id,label,ex,ey,bw:Math.min(width-2*margin,Math.max(22,label.length*7+8)),bh:14});
  }
  if(!items.length)return [];
  const mx=items.reduce((sum,p)=>sum+p.ex,0)/items.length;
  const my=items.reduce((sum,p)=>sum+p.ey,0)/items.length;
  const clampRect=(cx,cy,bw,bh)=>({
    x:Math.max(margin,Math.min(width-bw-margin,cx-bw/2)),
    y:Math.max(margin,Math.min(height-bh-margin,cy-bh/2)),
    width:bw,height:bh,
  });
  const inBounds=r=>r.x>=margin-1e-6&&r.y>=margin-1e-6&&r.x+r.width<=width-margin+1e-6&&r.y+r.height<=height-margin+1e-6;
  const coversDot=(r,pad=3)=>items.some(p=>p.ex>=r.x-pad&&p.ex<=r.x+r.width+pad&&p.ey>=r.y-pad&&p.ey<=r.y+r.height+pad);
  const placed=[];
  for(let i=0;i<items.length;i++){
    const item=items[i];
    const crowded=items.some((o,j)=>j!==i&&Math.abs(o.ex-item.ex)<(item.bw+o.bw)/2+gap+2&&Math.abs(o.ey-item.ey)<(item.bh+o.bh)/2+gap+2);
    const vx=item.ex-mx,vy=item.ey-my,len=Math.hypot(vx,vy);
    let ux,uy;
    if(len>1e-3){ux=vx/len;uy=vy/len;}
    else if(items.length>1){const a=Math.PI+(i*Math.PI*2)/items.length;ux=Math.cos(a);uy=Math.sin(a);}
    else{ux=0;uy=-1;}
    const candidates=[];
    if(!crowded)candidates.push([0,0]);
    const radii=[Math.max(item.bw/2+8,item.bh/2+8),24,30,38,48];
    const angles=[0,.55,-.55,1.15,-1.15,Math.PI/2,-Math.PI/2,2.2,-2.2,Math.PI];
    for(const r of radii){
      for(const a of angles){
        const ca=Math.cos(a),sa=Math.sin(a);
        candidates.push([(ux*ca-uy*sa)*r,(ux*sa+uy*ca)*r]);
      }
    }
    candidates.push([0,-20],[0,20],[-24,0],[24,0],[-24,-18],[24,-18],[-24,18],[24,18],[0,-34],[0,34],[-38,0],[38,0]);
    const pick=(checkDots,checkProtected,pad)=>{
      for(const [dx,dy] of candidates){
        const rect=clampRect(item.ex+dx,item.ey+dy,item.bw,item.bh);
        if(!inBounds(rect))continue;
        if(placed.some(p=>rectsOverlap(rect,p.rect,pad)))continue;
        if(checkProtected&&protectedRects.some(r=>rectsOverlap(rect,r,1)))continue;
        if(checkDots&&coversDot(rect,3))continue;
        return rect;
      }
      return null;
    };
    let rect=pick(true,true,gap)||pick(false,true,1);
    if(!rect){
      let best=null,bestDist=Infinity;
      for(let gy=margin;gy<=height-item.bh-margin;gy+=6){
        for(let gx=margin;gx<=width-item.bw-margin;gx+=6){
          const r={x:gx,y:gy,width:item.bw,height:item.bh};
          if(placed.some(p=>rectsOverlap(r,p.rect,1))||protectedRects.some(pr=>rectsOverlap(r,pr,0)))continue;
          const d=Math.hypot(gx+item.bw/2-item.ex,gy+item.bh/2-item.ey);
          if(d<bestDist){bestDist=d;best=r;}
        }
      }
      rect=best||pick(false,false,1)||clampRect(item.ex,item.ey,item.bw,item.bh);
    }
    placed.push({id:item.id,label:item.label,anchor:[item.ex,item.ey],rect,leaderFrom:rectEdgePoint(rect,item.ex,item.ey)});
  }
  return placed;
}

export function drawUndergroundMapLayer(c, underground, {project,width,height,font=canvasFont(10,700),protectedRects,avoidRects,passages=true,exits=true,onExitLayout}={}) {
  if(!underground?.level||!underground.passages?.length||(!passages&&!exits))return false;
  c.save();
  if(typeof c.rect==='function'&&typeof c.clip==='function'){c.beginPath();c.rect(0,0,width,height);c.clip();}
  if(passages){
    for(const passage of underground.passages){
      if(passage.polygon?.length>=3){
        c.beginPath();
        passage.polygon.forEach((p,i)=>{const q=Array.isArray(p)?project(p[0],p[1]):project(p.x,p.z);i?c.lineTo(...q):c.moveTo(...q);});
        c.closePath();
        const active=passage.id===underground.spaceId;
        c.fillStyle=active?'rgba(20, 62, 74, 0.86)':'rgba(26, 46, 56, 0.72)';
        c.fill();
        c.lineWidth=active?2:1.5;
        c.strokeStyle=active?'#88e3ec':'#58b4c0';
        c.stroke();
      }
      if(passage.points?.length>=2){
        c.beginPath();
        passage.points.forEach((p,i)=>{const q=Array.isArray(p)?project(p[0],p[1]):project(p.x,p.z);i?c.lineTo(...q):c.moveTo(...q);});
        c.setLineDash([4,3]);c.lineWidth=1.5;c.strokeStyle='#c8f6fa';c.stroke();c.setLineDash([]);
      }
    }
  }
  if(exits){
    const avoid=[...(protectedRects??[]),...(avoidRects??[]),...undergroundBadgeAvoidRects(underground,width)];
    const exitLayouts=layoutUndergroundExitLabels(underground.exits,{project,width,height,protectedRects:avoid});
    onExitLayout?.(exitLayouts);
    for(const item of exitLayouts){
      const [ex,ey]=item.anchor,[lx,ly]=item.leaderFrom;
      if(Math.hypot(ex-lx,ey-ly)>.5){
        c.beginPath();c.moveTo(lx,ly);c.lineTo(ex,ey);
        c.lineWidth=1;c.strokeStyle='#a8f0f6';c.stroke();
      }
      if(typeof c.arc==='function'){
        c.beginPath();c.arc(ex,ey,2.5,0,Math.PI*2);
        c.fillStyle='#a8f0f6';c.fill();
        c.lineWidth=1;c.strokeStyle='#103440';c.stroke();
      }else{
        c.fillStyle='#a8f0f6';c.fillRect(ex-2,ey-2,4,4);
      }
    }
    c.font=font;c.textAlign='center';c.textBaseline='middle';
    for(const item of exitLayouts){
      const {x:rx,y:ry,width:bw,height:bh}=item.rect;
      c.fillStyle='#184e5e';c.fillRect(rx,ry,bw,bh);
      c.strokeStyle='#a8f0f6';c.lineWidth=1;c.strokeRect(rx+.5,ry+.5,bw-1,bh-1);
      c.fillStyle='#f4feff';c.fillText(item.label,rx+bw/2,ry+bh/2);
    }
  }
  c.restore();
  return true;
}

export function measureUndergroundMapBadge(c, underground, {width,x,y=5,font=canvasFont(10,700)}={}) {
  const candidates=undergroundBadgeCandidates(underground);
  if(!candidates.length)return null;
  const hasWidth=Number.isFinite(width)&&width>0;
  const fixedX=Number.isFinite(x);
  const minX=hasWidth&&width<=100?22:28;
  const padRight=hasWidth&&width<=100?3:6;
  const maxW=hasWidth?Math.max(0,width-(fixedX?x:minX)-padRight):Infinity;
  const measure=text=>(c&&typeof c.measureText==='function'?c.measureText(text).width:text.length*7);
  let saved=false;
  if(c&&typeof c.measureText==='function'){
    if(typeof c.save==='function'){c.save();saved=true;}
    c.font=font;
  }
  let chosen=null;
  try{
    for(const cand of candidates){
      const textW=measure(cand);
      for(const padX of [12,6,4]){
        const bw=Math.ceil(textW+padX);
        if(bw<=maxW){
          chosen={label:cand,bw};
          break;
        }
      }
      if(chosen)break;
    }
    if(!chosen){
      const fallback=candidates[candidates.length-1];
      const rawBw=Math.ceil(measure(fallback)+4);
      chosen={label:fallback,bw:hasWidth?Math.min(rawBw,Math.max(0,maxW)):rawBw};
    }
  }finally{
    if(saved&&typeof c.restore==='function')c.restore();
  }
  const bh=16;
  let bw=chosen.bw;
  let bx=fixedX?x:Math.max(minX,(width||0)-bw-padRight);
  if(hasWidth){
    if(bx<0)bx=0;
    if(bx+bw>width){
      if(!fixedX)bx=Math.max(0,width-bw-padRight);
      if(bx+bw>width)bw=Math.max(0,width-bx);
    }
  }
  return {x:bx,y,width:bw,height:bh,label:chosen.label};
}

export function drawUndergroundMapBadge(c, underground, {width,x,y=5,font=canvasFont(10,700)}={}) {
  const rect=measureUndergroundMapBadge(c,underground,{width,x,y,font});
  if(!rect)return null;
  const {x:bx,width:bw,height:bh,label}=rect;
  c.save();
  c.font=font;
  c.fillStyle='#163d4a';c.fillRect(bx,y,bw,bh);
  c.strokeStyle='#7ad8e3';c.lineWidth=1;c.strokeRect(bx+.5,y+.5,bw-1,bh-1);
  c.fillStyle='#f2fdff';c.textAlign='center';c.textBaseline='middle';
  c.fillText(label,bx+bw/2,y+bh/2);
  c.restore();
  return rect;
}

const CHALLENGE_STATUS = Object.freeze({
  invited: '骑行比拼邀请已发出',
  staging: '骑到起点准备出发',
  racing: '骑行比拼进行中',
  finished: '骑行比拼已结束',
  declined: '骑行比拼邀请已谢绝',
  cancelled: '骑行比拼已取消',
  left: '对方已离开骑行比拼',
  expired: '骑行比拼已超时',
});

function formatCompactDistance(m) {
  if (!Number.isFinite(m) || m < 0) return '0m';
  return m < 1000 ? `${Math.round(m)}m` : `${(m / 1000).toFixed(1)}km`;
}

function resolveDeliveryRouteRemainingMeters(travel, { routeId, runId = null, pointId = null, kind = null, remainingMeters = null } = {}) {
  if (Number.isFinite(remainingMeters) && remainingMeters >= 0) return remainingMeters;
  if (!travel || typeof travel !== 'object') return null;
  if (!Number.isFinite(travel.remainingMeters) || travel.remainingMeters < 0) return null;
  const targetId = typeof travel.targetId === 'string' && travel.targetId.trim() ? travel.targetId.trim() : null;
  if (targetId) {
    const candidates = new Set([
      routeId,
      `delivery:${routeId}`,
      kind ? `delivery:${routeId}:${kind}` : null,
      pointId ? `delivery:${routeId}:${pointId}` : null,
      runId ? `delivery:${runId}` : null,
      runId,
    ].filter(Boolean));
    return candidates.has(targetId) ? travel.remainingMeters : null;
  }
  if (travel.routeId && travel.routeId === routeId) return travel.remainingMeters;
  return null;
}

export function deliveryHudTarget(state, run, route, options = {}) {
  if (run?.status !== 'active' || route?.routeId !== run.routeId) return null;
  const rawSnapshot = options?.stageSnapshot ?? options?.targetSnapshot ?? null;
  const snapshotMatches = Boolean(
    rawSnapshot &&
    (!rawSnapshot.runId || String(rawSnapshot.runId) === String(run.runId)) &&
    (!rawSnapshot.routeId || rawSnapshot.routeId === route.routeId) &&
    rawSnapshot.point &&
    Number.isFinite(rawSnapshot.point.x) &&
    Number.isFinite(rawSnapshot.point.z)
  );
  const point = snapshotMatches
    ? rawSnapshot.point
    : (route.checkpoints[run.nextCheckpoint] ?? route.checkpoints.at(-1));
  if (!point || !Number.isFinite(state?.x) || !Number.isFinite(state?.z)) return null;
  const {label, distance: straightDistance} = bearingTo(state, point);
  const destination = route.checkpoints.at(-1);
  const isDropoff = snapshotMatches
    ? Boolean(
      rawSnapshot.isDropoff === true
      || rawSnapshot.kind === 'dropoff'
      || rawSnapshot.phase === 'dropoff'
      || rawSnapshot.stage === 'dropoff'
      || (point === destination)
    )
    : (point === destination);
  const routeRemainingMeters = resolveDeliveryRouteRemainingMeters(options?.travel, {
    routeId: route.routeId,
    runId: run.runId,
    pointId: point.id,
    kind: isDropoff ? 'dropoff' : 'waypoint',
    remainingMeters: Number.isFinite(rawSnapshot?.remainingMeters) ? rawSnapshot.remainingMeters : options?.remainingMeters,
  });
  const hasRouteRemaining = Number.isFinite(routeRemainingMeters);
  const distance = hasRouteRemaining ? routeRemainingMeters : straightDistance;
  const distanceSource = hasRouteRemaining ? 'route' : 'straight';
  const dx = point.x - state.x;
  const dz = point.z - state.z;
  const nearTarget = Number.isFinite(straightDistance) && straightDistance < NEAR_DIRECTION_DEADZONE_M;
  const hasRelative = !nearTarget && Number.isFinite(state?.yaw) && Math.hypot(dx, dz) > 1e-6;
  const relativeDirection = hasRelative ? classifyPickupRelativeDirection(dx, dz, state.yaw) : '';
  const relativeText = relativeDirection
    ? pickupLocaleText(relativeDirection, RELATIVE_DIRECTION_EN[relativeDirection] ?? relativeDirection)
    : '';
  const routeName = t(route.name);
  const name = isDropoff ? message`${routeName}交货点` : message`${routeName}途经点`;
  const stageTag = nearTarget
    ? (isDropoff ? pickupLocaleText('已到交货点', 'At drop-off') : pickupLocaleText('已到途经点', 'At waypoint'))
    : (isDropoff ? pickupLocaleText('交货', 'Drop-off') : pickupLocaleText('途经', 'Waypoint'));
  const distDisplay = hasRouteRemaining
    ? pickupLocaleText(`路线剩余 ${formatCompactDistance(distance)}`, `Route ${formatCompactDistance(distance)}`)
    : formatCompactDistance(distance);
  const primaryLine = nearTarget
    ? [stageTag, formatCompactDistance(straightDistance)].filter(Boolean).join(' · ')
    : [stageTag, relativeText, t(label), distDisplay].filter(Boolean).join(' · ');
  const secondaryLine = name;
  return {
    runId: run.runId,
    routeId: route.routeId,
    stage: snapshotMatches ? (rawSnapshot.stage ?? rawSnapshot.phase ?? (isDropoff ? 'dropoff' : 'waypoint')) : (isDropoff ? 'dropoff' : 'waypoint'),
    revision: snapshotMatches && Number.isFinite(rawSnapshot.revision) ? rawSnapshot.revision : null,
    point,
    destination,
    distance,
    straightDistance,
    remainingMeters: hasRouteRemaining ? routeRemainingMeters : null,
    distanceSource,
    label,
    relativeDirection,
    isDropoff,
    nearTarget,
    primaryLine,
    secondaryLine,
    line: nearTarget
      ? `${name} · ${pickupLocaleText('已到达附近', 'Nearby')} · ${formatDistance(straightDistance)}`
      : hasRouteRemaining
        ? `${name} · ${t(label)} · ${pickupLocaleText(`路线剩余 ${formatDistance(distance)}`, `Route ${formatDistance(distance)}`)}`
        : `${name} · ${t(label)} · ${formatDistance(distance)}`,
  };
}

const RELATIVE_DIRECTION_EN = Object.freeze({
  '正前方': 'Ahead',
  '右前方': 'Front-right',
  '右侧': 'Right',
  '右后方': 'Back-right',
  '身后': 'Behind',
  '左后方': 'Back-left',
  '左侧': 'Left',
  '左前方': 'Front-left',
});

function classifyPickupRelativeDirection(dx, dz, yaw) {
  const fx = Math.sin(yaw);
  const fz = -Math.cos(yaw);
  const rx = Math.cos(yaw);
  const rz = Math.sin(yaw);
  const forward = dx * fx + dz * fz;
  const right = dx * rx + dz * rz;
  const angle = Math.atan2(right, forward);
  const octant = Math.PI / 8;
  if (Math.abs(angle) <= octant) return '正前方';
  if (angle > octant && angle <= 3 * octant) return '右前方';
  if (angle > 3 * octant && angle <= 5 * octant) return '右侧';
  if (angle > 5 * octant && angle <= 7 * octant) return '右后方';
  if (angle < -octant && angle >= -3 * octant) return '左前方';
  if (angle < -3 * octant && angle >= -5 * octant) return '左侧';
  if (angle < -5 * octant && angle >= -7 * octant) return '左后方';
  return '身后';
}

const PICKUP_LEVEL_HINTS = Object.freeze({
  underground: Object.freeze({
    zh: '你在地下通道，请返回地面取货',
    en: 'You are in the underground passage; return to street level to pick up',
  }),
  sunken: Object.freeze({
    zh: '你在下沉广场，请返回地面取货',
    en: 'You are in the sunken plaza; return to street level to pick up',
  }),
  stairs: Object.freeze({
    zh: '你在地下通道楼梯，请返回地面取货',
    en: 'You are on the passage stairs; return to street level to pick up',
  }),
});

function pickupLocaleText(zh, en) {
  return getLocale() === 'en' ? en : zh;
}

export function deliveryPickupTarget(state, route, options = {}) {
  const point = route?.pickup;
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.z) || !Number.isFinite(state?.x) || !Number.isFinite(state?.z)) return null;
  const {label, distance: straightDistance} = bearingTo(state, point);
  const routeRemainingMeters = resolveDeliveryRouteRemainingMeters(options?.travel, {
    routeId: route.routeId,
    pointId: point.id ?? 'pickup',
    kind: 'pickup',
    remainingMeters: options?.remainingMeters,
  });
  const hasRouteRemaining = Number.isFinite(routeRemainingMeters);
  const distance = hasRouteRemaining ? routeRemainingMeters : straightDistance;
  const distanceSource = hasRouteRemaining ? 'route' : 'straight';
  const dx = point.x - state.x;
  const dz = point.z - state.z;
  const nearTarget = Number.isFinite(straightDistance) && straightDistance < NEAR_DIRECTION_DEADZONE_M;
  const hasRelative = !nearTarget && Number.isFinite(state?.yaw) && Math.hypot(dx, dz) > 1e-6;
  const relativeDirection = hasRelative ? classifyPickupRelativeDirection(dx, dz, state.yaw) : '';
  const relativeText = relativeDirection
    ? pickupLocaleText(relativeDirection, RELATIVE_DIRECTION_EN[relativeDirection] ?? relativeDirection)
    : '';
  const isGroundPickup = Boolean(
    route?.level !== 'underground'
    && route?.surface !== false
    && (route?.groundPickup === true
      || Number.isFinite(point.sourceNodeId)
      || Number.isFinite(point.nodeId)
      || (Array.isArray(route?.roadIds) && route.roadIds.length > 0))
  );
  const rawLevel = options?.location?.level ?? null;
  const level = rawLevel && Object.hasOwn(PICKUP_LEVEL_HINTS, rawLevel) ? rawLevel : null;
  const levelHint = level ? pickupLocaleText(PICKUP_LEVEL_HINTS[level].zh, PICKUP_LEVEL_HINTS[level].en) : '';
  const routeName = t(route.name);
  const titlePart = pickupLocaleText(`${routeName}取货点`, `${routeName} pickup`);
  const groundTag = isGroundPickup ? pickupLocaleText('地面取货', 'Street-level pickup') : '';
  const distancePart = hasRouteRemaining
    ? pickupLocaleText(`距取货点（路线）${formatDistance(distance)}`, `To pickup (route) ${formatDistance(distance)}`)
    : pickupLocaleText(`距取货点（直线）${formatDistance(distance)}`, `To pickup (straight) ${formatDistance(distance)}`);
  const shortDist = hasRouteRemaining
    ? pickupLocaleText(`路线 ${formatCompactDistance(distance)}`, `Route ${formatCompactDistance(distance)}`)
    : formatCompactDistance(distance);
  const compassText = t(label);
  const primaryLine = level
    ? [pickupLocaleText('请回地面', 'Return to street'), relativeText || compassText, shortDist].filter(Boolean).join(' · ')
    : nearTarget
      ? [pickupLocaleText('已到取货点', 'At pickup'), formatCompactDistance(straightDistance)].filter(Boolean).join(' · ')
      : [
          isGroundPickup ? pickupLocaleText('地面取货', 'Street pickup') : pickupLocaleText('取货', 'Pickup'),
          relativeText,
          compassText,
          shortDist,
        ].filter(Boolean).join(' · ');
  const secondaryLine = titlePart;
  const parts = [titlePart, groundTag, relativeText, nearTarget ? '' : compassText, distancePart, levelHint].filter(Boolean);
  return {
    point,
    destination: point,
    distance,
    straightDistance,
    remainingMeters: hasRouteRemaining ? routeRemainingMeters : null,
    distanceSource,
    label,
    relativeDirection,
    nearTarget,
    level,
    levelHint,
    isGroundPickup,
    primaryLine,
    secondaryLine,
    line: parts.join(' · '),
  };
}

export function deliveryMapMarker(project, point, size, origin = [size / 2, size / 2]) {
  const [x, y] = project(point.x, point.z);
  const [originX, originY] = origin;
  const dx = x - originX, dy = y - originY;
  const margin = 10;
  const limit = (delta, start) => delta === 0 ? Infinity : (delta > 0 ? size - margin - start : margin - start) / delta;
  const ratio = Math.min(1, limit(dx, originX), limit(dy, originY));
  return {x: originX + ratio * dx, y: originY + ratio * dy, angle: Math.atan2(dy, dx), offMap: ratio < 1};
}

function paintDeliveryMarker(c, marker, waypoint) {
  c.save();
  c.translate(marker.x, marker.y);
  c.fillStyle = waypoint ? '#eaf9ff' : '#56d9ee';
  c.strokeStyle = '#163845';
  c.lineWidth = 2;
  if (marker.offMap) {
    c.rotate(marker.angle);
    c.beginPath(); c.moveTo(6, 0); c.lineTo(-4, -4); c.lineTo(-4, 4); c.closePath();
    c.fill(); c.stroke();
  } else {
    c.fillRect(-4, -4, 8, 8);
    c.strokeRect(-4, -4, 8, 8);
  }
  c.restore();
}

const write=(node,text)=>{if(node&&node.textContent!==text)node.textContent=text;};
const keysSig=obj=>{
  if(!obj)return '';
  let s='';
  for(const k in obj)if(Object.hasOwn(obj,k))s+=k+'\x1f';
  return s;
};
export function resolveDeliveryStageState(delivery, route = null) {
  const run = delivery?.run ?? null;
  const active = run?.status === 'active';
  const completed = Boolean(delivery?.completed || run?.status === 'completed');
  const rawStage = typeof delivery?.deliveryStage === 'string' && delivery.deliveryStage
    ? delivery.deliveryStage
    : (active
      ? (delivery?.canComplete ? 'ready' : delivery?.advancePending ? 'awaiting-ack' : 'enroute')
      : completed ? 'completed'
        : run?.status === 'cancelled' ? 'cancelled'
          : run?.status === 'expired' ? 'expired'
            : 'idle');
  const stage = active && delivery?.canComplete ? 'ready'
    : active && delivery?.advancePending && rawStage === 'enroute' ? 'awaiting-ack'
      : rawStage;
  const reason = delivery?.reason ?? null;
  const remaining = {
    distanceMeters: Number.isFinite(delivery?.remaining?.distanceMeters) ? Math.max(0, delivery.remaining.distanceMeters) : 0,
    timeMs: Number.isFinite(delivery?.remaining?.timeMs) ? Math.max(0, delivery.remaining.timeMs) : 0,
    checkpoints: Number.isFinite(delivery?.remaining?.checkpoints) ? Math.max(0, delivery.remaining.checkpoints) : 0,
  };
  const parkProgress = Number.isFinite(delivery?.parkProgress)
    ? clamp01(delivery.parkProgress)
    : (stage === 'ready' || stage === 'completed' ? 1 : 0);
  const parkPercent = Math.round(parkProgress * 100);
  const checkpoints = Array.isArray(route?.checkpoints) ? route.checkpoints : [];
  const nextIdx = Number.isFinite(run?.nextCheckpoint) ? run.nextCheckpoint : 0;
  const isDropoffPhase = Boolean(active && checkpoints.length > 0 && nextIdx >= checkpoints.length - 1);
  const flavor = delivery?.flavor ?? route?.flavor ?? null;
  const cargoTag = flavor
    ? (getLocale() === 'en'
      ? [flavor.shopNameEn || flavor.shopName, flavor.itemNameEn || flavor.itemName].filter(Boolean).join(' · ')
      : [flavor.shopName, flavor.itemName].filter(Boolean).join(' · '))
    : '';
  const dropoffTag = flavor
    ? (getLocale() === 'en' ? (flavor.dropoffHintEn || flavor.dropoffHint || '') : (flavor.dropoffHint || ''))
    : '';

  if (stage === 'ready') {
    const baseHint = pickupLocaleText('已停稳，可立即交货结算。', 'Stopped in zone. Ready to deliver and settle.');
    const extra = [cargoTag, dropoffTag].filter(Boolean).join(' · ');
    return {
      stage,
      reason,
      remaining,
      parkProgress,
      parkPercent,
      isDropoffPhase: true,
      actionKind: 'complete',
      showPrimaryButton: true,
      primaryDisabled: false,
      primaryLabel: t('交货'),
      stageHint: extra ? `${extra} · ${baseHint}` : baseHint,
      autoRevealDetails: true,
    };
  }
  if (stage === 'awaiting-ack') {
    const canRetry = Boolean(delivery?.advancePending);
    return {
      stage,
      reason,
      remaining,
      parkProgress,
      parkPercent,
      isDropoffPhase,
      actionKind: canRetry ? 'retry' : null,
      showPrimaryButton: true,
      primaryDisabled: !canRetry,
      primaryLabel: canRetry ? t('重试检查点') : pickupLocaleText('确认中…', 'Confirming…'),
      stageHint: canRetry
        ? pickupLocaleText('途经点确认中，如未前进可点击「重试检查点」。', 'Confirming checkpoint. Tap Retry Checkpoint if it stalls.')
        : pickupLocaleText('正在同步途经点确认，请稍候…', 'Syncing checkpoint confirmation…'),
      autoRevealDetails: true,
    };
  }
  if (stage === 'parking') {
    let primaryLabel = pickupLocaleText(`停稳中 ${parkPercent}%`, `Stopping ${parkPercent}%`);
    let stageHint = pickupLocaleText(`正在交货圈内停稳（${parkPercent}%），保持静止即可交货。`, `Holding steady in drop-off zone (${parkPercent}%) before hand-off.`);
    if (reason === 'out_of_zone') {
      primaryLabel = pickupLocaleText('回到交货圈停稳', 'Return to drop-off zone');
      stageHint = pickupLocaleText('已离开交货圈，请回到圈内停稳后交货。', 'Outside drop-off zone. Return inside and stop to deliver.');
    } else if (reason === 'input_blocked') {
      primaryLabel = pickupLocaleText('先关闭弹窗交货', 'Close overlay to deliver');
      stageHint = pickupLocaleText('请先关闭手机或弹窗，再停稳交货。', 'Close the phone or overlay, then stop to deliver.');
    } else if (reason === 'motion_reset' || reason === 'long_frame') {
      primaryLabel = pickupLocaleText('沿路移入圈内停稳', 'Move into zone & stop');
      stageHint = pickupLocaleText('位移采样已重置，请沿路移入交货圈并停稳。', 'Motion reset. Move smoothly into the drop-off zone and stop.');
    }
    if (dropoffTag) stageHint = `${dropoffTag} · ${stageHint}`;
    return {
      stage,
      reason,
      remaining,
      parkProgress,
      parkPercent,
      isDropoffPhase: true,
      actionKind: null,
      showPrimaryButton: true,
      primaryDisabled: true,
      primaryLabel,
      stageHint,
      autoRevealDetails: true,
    };
  }
  if (stage === 'threshold-short') {
    const remMeters = Math.ceil(remaining.distanceMeters);
    const remSec = Math.ceil(remaining.timeMs / 1000);
    const byDistance = reason === 'min_distance_short' || remMeters > 0;
    const primaryLabel = byDistance
      ? pickupLocaleText(`还差 ${remMeters}m 有效路程`, `${remMeters}m route left`)
      : pickupLocaleText(`还需行进 ${remSec}s`, `${remSec}s travel left`);
    const stageHint = byDistance
      ? pickupLocaleText(`已近交货点，还差约 ${remMeters} 米有效路程，请沿路段续行后再停稳交货。`, `Near drop-off: ~${remMeters} m of valid route distance still required.`)
      : pickupLocaleText(`已近交货点，还需稳定行进约 ${remSec} 秒后再停稳交货。`, `Near drop-off: ~${remSec}s of steady travel still required.`);
    return {
      stage,
      reason,
      remaining,
      parkProgress,
      parkPercent,
      isDropoffPhase: true,
      actionKind: null,
      showPrimaryButton: true,
      primaryDisabled: true,
      primaryLabel,
      stageHint,
      autoRevealDetails: true,
    };
  }
  if (stage === 'at-checkpoint') {
    const primaryLabel = isDropoffPhase
      ? pickupLocaleText('已进交货圈·停稳中', 'In drop-off · Stopping')
      : pickupLocaleText('已到途经点', 'At waypoint');
    let stageHint = isDropoffPhase
      ? pickupLocaleText('已进入交货圈，请减速停稳等待交货按钮就绪。', 'Entered drop-off zone. Slow down and stop to unlock delivery.')
      : pickupLocaleText('已到达途经点，继续沿路线前往交货点。', 'Reached waypoint. Continue to the drop-off point.');
    if (reason === 'motion_reset') {
      stageHint = pickupLocaleText('请沿路线正常移动进入圈内以记录有效路程。', 'Move along the route into the zone to record valid travel.');
    }
    return {
      stage,
      reason,
      remaining,
      parkProgress,
      parkPercent,
      isDropoffPhase,
      actionKind: null,
      showPrimaryButton: true,
      primaryDisabled: true,
      primaryLabel,
      stageHint,
      autoRevealDetails: true,
    };
  }
  if (stage === 'enroute') {
    let stageHint = '';
    if (reason === 'chunk_unavailable') {
      stageHint = pickupLocaleText('前方街区加载中，请稍候片刻。', 'Ahead block is loading. Please wait.');
    } else if (reason === 'vehicle_capacity') {
      stageHint = pickupLocaleText('当前载具载重不足，请更换合适载具。', 'Current vehicle cannot carry this cargo tier.');
    } else if (reason === 'input_blocked') {
      stageHint = pickupLocaleText('请先关闭弹窗后继续配送。', 'Close the overlay to continue delivery.');
    }
    return {
      stage,
      reason,
      remaining,
      parkProgress,
      parkPercent,
      isDropoffPhase,
      actionKind: null,
      showPrimaryButton: false,
      primaryDisabled: true,
      primaryLabel: t('交货'),
      stageHint,
      autoRevealDetails: false,
    };
  }
  return {
    stage,
    reason,
    remaining,
    parkProgress,
    parkPercent,
    isDropoffPhase: false,
    actionKind: null,
    showPrimaryButton: false,
    primaryDisabled: true,
    primaryLabel: t('交货'),
    stageHint: stage === 'expired'
      ? pickupLocaleText('配送单已过期，可重新接单。', 'Delivery order expired. You can accept a new order.')
      : '',
    autoRevealDetails: false,
  };
}

function formatOfferPricingBadge(offer) {
  const pricing = offer?.pricingMeta ?? explainDeliveryPricing(offer);
  if (!pricing) return null;
  const isVerified = pricing.pricingStatus === 'verified-1to1';
  const label = getLocale() === 'en'
    ? (isVerified ? 'Walk/Bike · 1:1 local rate' : 'Vehicle · Express cargo')
    : (isVerified ? '步行/骑行 · 1:1 跑腿价' : '需载具 · 跨街专送');
  const title = getLocale() === 'en'
    ? (isVerified
      ? 'Zero-cost walk/bike short delivery priced 1:1 with Changsha street rates.'
      : 'Vehicle-required long-distance express route for multi-item cargo (not standard single-meal rate).')
    : (isVerified
      ? (pricing.tariffNote || '1:1 现实长沙近距跑腿价（4–12 元档）')
      : (pricing.tariffNote || '需单车或载具跨街配送多件货品，报价高于普通单份外卖。'));
  return { status: pricing.pricingStatus || 'unknown', label, title };
}

export const DELIVERY_COMPLETED_BANNER_TTL_MS = 4000;

export function createDeliveryCompletionBannerState({
  ttlMs = DELIVERY_COMPLETED_BANNER_TTL_MS,
  now = () => (globalThis.performance?.now?.() ?? Date.now()),
} = {}) {
  let seq = 0;
  let current = null;
  const read = (nowMs = now()) => {
    if (!current) return null;
    if (Number.isFinite(current.expiresAtMs) && nowMs >= current.expiresAtMs) {
      current = null;
      return null;
    }
    return current;
  };
  return {
    record({ runId = null, routeId = null, reward } = {}, nowMs = now()) {
      const eventId = `delivery-complete-${++seq}`;
      const createdAtMs = Number.isFinite(nowMs) ? nowMs : now();
      current = Object.freeze({
        eventId,
        runId: runId ?? null,
        routeId: routeId ?? null,
        reward,
        createdAtMs,
        expiresAtMs: createdAtMs + Math.max(1, Number(ttlMs) || DELIVERY_COMPLETED_BANNER_TTL_MS),
      });
      return current;
    },
    read,
    expireIfMatching(eventId, nowMs = now()) {
      if (!current || current.eventId !== eventId) return false;
      if (Number.isFinite(current.expiresAtMs) && nowMs < current.expiresAtMs) return false;
      current = null;
      return true;
    },
    dismiss(reason = 'manual') {
      if (!current) return false;
      current = null;
      return Boolean(reason);
    },
    isActive(nowMs = now()) {
      return read(nowMs) !== null;
    },
  };
}

function measurePickupDistance(route, position, offer = null) {
  if (Number.isFinite(offer?.pickupDistance)) return offer.pickupDistance;
  if (!route?.pickup || !Number.isFinite(position?.x) || !Number.isFinite(position?.z)) return null;
  return Math.hypot(position.x - route.pickup.x, position.z - route.pickup.z);
}

function isWithinPickupRange(route, position, offer = null) {
  if (!route?.pickup) return false;
  const dist = measurePickupDistance(route, position, offer);
  if (!Number.isFinite(dist)) return false;
  const radius = Number.isFinite(route.pickup.radius) ? route.pickup.radius : 4;
  if (dist > radius) return false;
  if (Number.isFinite(position?.y) && Number.isFinite(route.pickup.y)) {
    const tol = Number.isFinite(route.pickup.verticalTolerance) ? route.pickup.verticalTolerance : 1.25;
    if (Math.abs(position.y - route.pickup.y) > tol) return false;
  }
  return true;
}

export function resolveDeliveryPrimaryInteract({
  delivery = null,
  position = null,
  locatedRouteId = null,
  nowMs = (globalThis.performance?.now?.() ?? Date.now()),
} = {}) {
  if (!delivery) return null;
  const loading = Boolean(delivery.loading);
  const run = delivery.run?.status === 'active' ? delivery.run : null;
  const activeLocatedId = locatedRouteId ?? delivery.locatedRouteId ?? null;
  if (run) {
    const route = delivery.route ?? getDeliveryRoute(run.routeId);
    const handoff = route?.checkpoints?.at(-1) ?? null;
    const distance = handoff && Number.isFinite(position?.x) && Number.isFinite(position?.z)
      ? Math.hypot(position.x - handoff.x, position.z - handoff.z)
      : null;
    if (delivery.canComplete) {
      return Object.freeze({
        action: 'complete',
        consume: true,
        loading,
        runId: run.runId,
        routeId: run.routeId,
        locatedRouteId: null,
        distance,
        routeName: route?.name ?? '',
        label: route ? message`交货 · ${t(route.name)}` : t('交货'),
        reason: 'active-handoff-ready',
        atMs: nowMs,
      });
    }
    return null;
  }
  const offers = Array.isArray(delivery.offers) ? delivery.offers : [];
  if (activeLocatedId) {
    const locatedOffer = offers.find(o => o.routeId === activeLocatedId) ?? null;
    const route = locatedOffer ?? getDeliveryRoute(activeLocatedId);
    const distance = measurePickupDistance(route, position, locatedOffer);
    const inRange = isWithinPickupRange(route, position, locatedOffer);
    if (locatedOffer?.pickupState === 'ready' || locatedOffer?.canPickup === true) {
      return Object.freeze({
        action: 'begin',
        consume: true,
        loading: false,
        runId: null,
        routeId: activeLocatedId,
        locatedRouteId: activeLocatedId,
        distance,
        routeName: route?.name ?? '',
        label: route ? message`取货接单 · ${t(route.name)}` : t('取货接单'),
        reason: 'located-pickup-ready',
        atMs: nowMs,
      });
    }
    if (loading && inRange) {
      return Object.freeze({
        action: 'begin-loading',
        consume: true,
        loading: true,
        runId: null,
        routeId: activeLocatedId,
        locatedRouteId: activeLocatedId,
        distance,
        routeName: route?.name ?? '',
        label: route ? message`正在准备取货 · ${t(route.name)}` : t('正在准备取货…'),
        reason: 'located-pickup-loading-in-range',
        atMs: nowMs,
      });
    }
    // Located route is far away: do NOT fall back to another route; preserve social interaction.
    return null;
  }
  const ready = offers.find(o => o.pickupState === 'ready' || o.canPickup === true) ?? null;
  if (ready) {
    const route = getDeliveryRoute(ready.routeId) ?? ready;
    const distance = measurePickupDistance(route, position, ready);
    return Object.freeze({
      action: 'begin',
      consume: true,
      loading: false,
      runId: null,
      routeId: ready.routeId,
      locatedRouteId: null,
      distance,
      routeName: route?.name ?? '',
      label: route ? message`取货接单 · ${t(route.name)}` : t('取货接单'),
      reason: 'unlocated-nearest-ready',
      atMs: nowMs,
    });
  }
  return null;
}

export function createDeliveryPrimaryInteractQueue({
  loadModule = () => Promise.resolve(),
  resolveState = () => ({ delivery: null, position: null, locatedRouteId: null }),
  executeBegin = () => Promise.resolve({ ok: false }),
  executeComplete = () => Promise.resolve({ ok: false }),
  onFeedback = () => {},
  now = () => (globalThis.performance?.now?.() ?? Date.now()),
  maxLog = 40,
} = {}) {
  const logs = [];
  let pendingRouteId = null;
  let pendingSeq = 0;
  let inFlightBeginRouteId = null;
  let inFlightCompleteRunId = null;
  const record = entry => {
    logs.push(Object.freeze(entry));
    if (logs.length > maxLog) logs.splice(0, logs.length - maxLog);
  };
  function trigger() {
    const snapshot = resolveState() ?? {};
    const atMs = now();
    const resolved = resolveDeliveryPrimaryInteract({
      delivery: snapshot.delivery,
      position: snapshot.position,
      locatedRouteId: snapshot.locatedRouteId,
      nowMs: atMs,
    });
    if (!resolved) {
      record({
        loading: Boolean(snapshot.delivery?.loading),
        runId: snapshot.delivery?.run?.runId ?? null,
        routeId: null,
        locatedRouteId: snapshot.locatedRouteId ?? snapshot.delivery?.locatedRouteId ?? null,
        distance: null,
        action: 'pass-through',
        reason: 'no-eligible-delivery-interact',
        atMs,
      });
      return { consumed: false, action: null, resolved: null };
    }
    if (resolved.action === 'complete') {
      if (inFlightCompleteRunId === resolved.runId) {
        record({ ...resolved, action: 'complete-deduped', reason: 'complete-in-flight' });
        return { consumed: true, action: 'complete-deduped', resolved };
      }
      inFlightCompleteRunId = resolved.runId;
      record(resolved);
      Promise.resolve(executeComplete(resolved.runId)).finally(() => {
        if (inFlightCompleteRunId === resolved.runId) inFlightCompleteRunId = null;
      });
      return { consumed: true, action: 'complete', resolved };
    }
    if (resolved.action === 'begin') {
      if (inFlightBeginRouteId === resolved.routeId) {
        record({ ...resolved, action: 'begin-deduped', reason: 'begin-in-flight' });
        return { consumed: true, action: 'begin-deduped', resolved };
      }
      pendingRouteId = null;
      inFlightBeginRouteId = resolved.routeId;
      record(resolved);
      Promise.resolve(executeBegin(resolved.routeId)).finally(() => {
        if (inFlightBeginRouteId === resolved.routeId) inFlightBeginRouteId = null;
      });
      return { consumed: true, action: 'begin', resolved };
    }
    if (resolved.action === 'begin-loading') {
      if (pendingRouteId === resolved.routeId) {
        record({ ...resolved, action: 'begin-loading-deduped', reason: 'load-already-queued' });
        return { consumed: true, action: 'begin-loading-deduped', resolved };
      }
      pendingRouteId = resolved.routeId;
      const mySeq = ++pendingSeq;
      record(resolved);
      onFeedback({
        state: 'pending',
        routeId: resolved.routeId,
        text: t('配送模块加载中，就绪后自动确认取货…'),
      });
      Promise.resolve(loadModule()).then(() => {
        if (pendingSeq !== mySeq || pendingRouteId !== resolved.routeId) return;
        pendingRouteId = null;
        const nextSnap = resolveState() ?? {};
        const recheckAt = now();
        const nextResolved = resolveDeliveryPrimaryInteract({
          delivery: nextSnap.delivery,
          position: nextSnap.position,
          locatedRouteId: nextSnap.locatedRouteId,
          nowMs: recheckAt,
        });
        const sameId = nextResolved?.action === 'begin' && nextResolved.routeId === resolved.routeId;
        if (sameId && !inFlightBeginRouteId) {
          inFlightBeginRouteId = resolved.routeId;
          record({ ...nextResolved, reason: 'post-load-reverified-begin' });
          Promise.resolve(executeBegin(resolved.routeId)).finally(() => {
            if (inFlightBeginRouteId === resolved.routeId) inFlightBeginRouteId = null;
          });
        } else {
          const reason = nextSnap.delivery?.run?.status === 'active'
            ? 'post-load-already-active'
            : (nextSnap.locatedRouteId ?? nextSnap.delivery?.locatedRouteId) !== resolved.routeId
              ? 'post-load-located-changed'
              : 'post-load-out-of-range-or-unready';
          record({
            loading: Boolean(nextSnap.delivery?.loading),
            runId: nextSnap.delivery?.run?.runId ?? null,
            routeId: resolved.routeId,
            locatedRouteId: nextSnap.locatedRouteId ?? nextSnap.delivery?.locatedRouteId ?? null,
            distance: nextResolved?.distance ?? null,
            action: 'begin-aborted',
            reason,
            atMs: recheckAt,
          });
          if (reason === 'post-load-out-of-range-or-unready') {
            onFeedback({
              state: 'error',
              routeId: resolved.routeId,
              text: t('取货点已超出范围或暂不可接单，请靠近取货点后重试。'),
            });
          }
        }
      }, () => {
        if (pendingSeq !== mySeq) return;
        pendingRouteId = null;
        record({
          loading: false,
          runId: null,
          routeId: resolved.routeId,
          locatedRouteId: resolved.locatedRouteId,
          distance: resolved.distance,
          action: 'begin-load-failed',
          reason: 'module-load-error',
          atMs: now(),
        });
        onFeedback({
          state: 'error',
          routeId: resolved.routeId,
          text: t('配送模块加载失败，请稍后重试。'),
        });
      });
      return { consumed: true, action: 'begin-loading', resolved };
    }
    return { consumed: false, action: null, resolved };
  }
  return {
    trigger,
    cancelPending() {
      pendingRouteId = null;
      pendingSeq += 1;
    },
    getLogs: () => [...logs],
  };
}

function cleanNavText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

export function resolveHudNavigation({state,inside,navFocus,route,deliveryTarget,tracked}) {
  if(inside){
    const mode=state?.cameraMode??state?.viewMode;
    return mode==='third'
      ? {inside:true,bearing:localizedPack('室内 · 第三人称','Indoors · Third person')}
      : {inside:true,bearing:localizedPack('室内 · 第一人称','Indoors · First person')};
  }
  const active=navFocus?.activeTarget??null;
  const delivery=Boolean(navFocus?.activeSource==='delivery'||(!navFocus?.deliverySuppressed&&deliveryTarget&&navFocus?.activeSource!=='place'));
  const place=route?.reachable?route.requestPoi:null;
  const navigating=delivery||navFocus?.activeSource==='place'||Boolean(place);
  if(!navigating){
    const rawGoal=tracked?.type==='photo'?null:tracked;
    const trackedName=cleanNavText(rawGoal?.short)||cleanNavText(rawGoal?.name);
    const goal=rawGoal&&trackedName?rawGoal:null;
    return {
      source:goal?'tracked':'none',
      goal,
      bearing:goal?`${goal.done?t('✓ 已记录'):t(goal.label)} · ${t(trackedName)} · ${formatDistance(goal.distance)}`:'',
    };
  }
  const matching=place&&(!active?.id||active.id===place.id)?place:null;
  const world=delivery
    ?(deliveryTarget?.point??active?.world??active?.point??null)
    :(active?.world??matching?.world??null);
  const id=active?.poiId??active?.id??(delivery?(deliveryTarget?.point?.id??deliveryTarget?.routeId??null):(matching?.id??null));
  const name=delivery
    ?(cleanNavText(active?.name)||cleanNavText(deliveryTarget?.secondaryLine)||cleanNavText(deliveryTarget?.title)||cleanNavText(deliveryTarget?.label))
    :(cleanNavText(active?.name)||cleanNavText(matching?.name));
  if(!delivery&&!name){
    return {source:'none',id:null,name:null,bearing:'',arrived:false,goal:null,deliveryTarget:null};
  }
  const arrived=Boolean(state?.arrived&&route?.reachable&&(!route.targetId||!state.targetId||state.targetId===route.targetId)
    &&(!id||!route.poiId||id===route.poiId));
  const goal=Number.isFinite(world?.x)&&Number.isFinite(world?.z)?{id,world}:null;
  const direction=goal?bearingTo(state,world):null;
  const bearing=[name&&t(name),arrived?localizedPack('已到达','Arrived'):direction&&
    `${t(direction.label)} · ${localizedPack('直距','Direct')} ${formatDistance(direction.distance)}`].filter(Boolean).join(' · ');
  return {
    source:delivery?'delivery':'place',
    id,
    name:name||null,
    bearing,
    arrived,
    goal:delivery&&deliveryTarget?null:goal,
    deliveryTarget:delivery?deliveryTarget:null,
  };
}

export function createNavigationFocusController() {
  let activeSource = 'none'; // 'none' | 'place' | 'delivery'
  let deliverySuppressed = false;
  let placeTarget = null;
  let deliveryTarget = null;
  let revision = 0;
  function snapshot() {
    const activeTarget = activeSource === 'delivery'
      ? deliveryTarget
      : activeSource === 'place'
        ? placeTarget
        : null;
    return Object.freeze({
      activeSource,
      deliverySuppressed,
      activeTarget,
      backgroundDelivery: activeSource !== 'delivery' && deliveryTarget ? deliveryTarget : null,
      backgroundPlace: activeSource !== 'place' && placeTarget ? placeTarget : null,
      activeTargetCount: activeTarget ? 1 : 0,
      revision,
    });
  }
  return {
    selectPlace(target) {
      placeTarget = target ? Object.freeze({ ...target, source: 'place' }) : null;
      if (placeTarget) {
        activeSource = 'place';
        if (deliveryTarget) deliverySuppressed = true;
      } else if (activeSource === 'place') {
        activeSource = 'none';
      }
      revision += 1;
      return snapshot();
    },
    selectDelivery(target) {
      deliveryTarget = target ? Object.freeze({ ...target, source: 'delivery' }) : null;
      if (deliveryTarget) {
        activeSource = 'delivery';
        deliverySuppressed = false;
      } else {
        deliverySuppressed = false;
        if (activeSource === 'delivery') activeSource = 'none';
      }
      revision += 1;
      return snapshot();
    },
    clearPlace() {
      placeTarget = null;
      if (activeSource === 'place') activeSource = 'none';
      revision += 1;
      return snapshot();
    },
    clearDelivery() {
      deliveryTarget = null;
      deliverySuppressed = false;
      if (activeSource === 'delivery') activeSource = 'none';
      revision += 1;
      return snapshot();
    },
    resumeDelivery() {
      if (!deliveryTarget) return snapshot();
      activeSource = 'delivery';
      deliverySuppressed = false;
      revision += 1;
      return snapshot();
    },
    resumePlace() {
      if (!placeTarget) return snapshot();
      activeSource = 'place';
      if (deliveryTarget) deliverySuppressed = true;
      revision += 1;
      return snapshot();
    },
    snapshot,
  };
}

export function buildDeliveryTemporaryMapPlaces(delivery = null) {
  if (!delivery || typeof delivery !== 'object') return [];
  const items = [];
  const run = delivery.run?.status === 'active' ? delivery.run : null;
  if (run) {
    const route = delivery.route ?? getDeliveryRoute(run.routeId);
    if (route && Array.isArray(route.checkpoints) && route.checkpoints.length) {
      const nextIndex = Math.max(0, Math.min(route.checkpoints.length - 1, Number(run.nextCheckpoint) || 0));
      const lastIndex = route.checkpoints.length - 1;
      if (nextIndex < lastIndex) {
        const cp = route.checkpoints[nextIndex];
        items.push(Object.freeze({
          id: `delivery:${route.routeId}:waypoint:${cp.id}`,
          name: `途经点 · ${route.name}`,
          district: '配送任务',
          category: '跑腿配送',
          mapCategory: 'work',
          temporary: true,
          streetAnchor: true,
          deliveryTargetKind: 'waypoint',
          routeId: route.routeId,
          runId: run.runId,
          world: Object.freeze({ x: cp.x, y: cp.y, z: cp.z }),
          radius: cp.radius ?? 9,
          serviceNote: `当前配送途经点（${route.name}），可规划步行路线前往确认。`,
          searchAliases: Object.freeze(['途经', '途经点', '配送', '跑腿', route.name, route.routeId]),
        }));
      }
      const handoff = route.checkpoints[lastIndex];
      items.push(Object.freeze({
        id: `delivery:${route.routeId}:handoff`,
        name: `交货点 · ${route.name}`,
        district: '配送任务',
        category: '跑腿配送',
        mapCategory: 'work',
        temporary: true,
        streetAnchor: true,
        deliveryTargetKind: 'handoff',
        routeId: route.routeId,
        runId: run.runId,
        world: Object.freeze({ x: handoff.x, y: handoff.y, z: handoff.z }),
        radius: handoff.radius ?? 4,
        serviceNote: `当前配送交货点（${route.name}），到达后按 E 或点击交货完成结算。`,
        searchAliases: Object.freeze(['交货', '交货点', '送达', '配送', '跑腿', route.name, route.routeId]),
      }));
    }
    return items;
  }
  const seenRouteIds = new Set();
  const pushPickup = route => {
    if (!route?.pickup || seenRouteIds.has(route.routeId)) return;
    seenRouteIds.add(route.routeId);
    items.push(Object.freeze({
      id: `delivery:${route.routeId}:pickup`,
      name: `取货点 · ${route.name}`,
      district: '配送任务',
      category: '跑腿配送',
      mapCategory: 'work',
      temporary: true,
      streetAnchor: true,
      deliveryTargetKind: 'pickup',
      routeId: route.routeId,
      world: Object.freeze({ x: route.pickup.x, y: route.pickup.y, z: route.pickup.z }),
      radius: route.pickup.radius ?? 4,
      serviceNote: `配送取货点（${route.name}，全程约 ${Math.round(route.length)} 米），到达取货点后可接单。`,
      searchAliases: Object.freeze(['取货', '取货点', '接单', '配送', '跑腿', route.name, route.routeId]),
    }));
  };
  if (delivery.locatedRouteId) {
    pushPickup(getDeliveryRoute(delivery.locatedRouteId));
  }
  if (Array.isArray(delivery.offers)) {
    for (const offer of delivery.offers.slice(0, 6)) {
      pushPickup(getDeliveryRoute(offer.routeId) ?? offer);
    }
  }
  return items;
}

export function createRideHud({
  doc = globalThis.document, getDeliveryState = () => null, onDeliveryAction = () => {},
  getRideChallenge = () => null, onRideChallengeAction = () => {},
  getPlayerLocation = () => null, getTravelState = () => null,
  onPickupMarkerChange = () => {}, onDeliveryMarkerChange = () => {},
} = {}) {
  const listeners = new AbortController();
  const el = id => doc?.getElementById(id);
  const board = el('delivery-board'), toggle = el('delivery-toggle'), action = el('delivery-action');
  const offers = el('delivery-offers'), cancel = el('delivery-cancel'), direction = el('delivery-direction');
  const challengeAction = el('ride-challenge-action');
  let expanded = false, directionHidden = false, runId = null, lastState = null;
  let challenge = null, acceptedChallenge = null, dismissedChallenge = null, lastOffers = null, deliveryAction = null;
  let pendingDeliveryRoute = null, localDeliveryFeedback = null, locatedRouteId = null;
  let submittingAction = null, retryCompleteFailed = false;
  let lastPickupMarkerKey = null, lastDeliveryMarkerKey = null;
  let statusPrimaryEl = null, statusSepNode = null, statusSecondaryEl = null, statusMountedOn = null;
  const syncStatusNode = (status, line, primaryLine, secondaryLine) => {
    visible(status, Boolean(line));
    attribute(status, 'title', line);
    attribute(status, 'aria-label', line);
    if (!status) return;
    const canStructure = typeof doc?.createElement === 'function'
      && (typeof status.replaceChildren === 'function' || typeof status.appendChild === 'function');
    if (!canStructure) {
      write(status, line);
      return;
    }
    const nextPrimary = line ? (primaryLine || line) : '';
    const nextSecondary = line ? (secondaryLine || '') : '';
    if (statusMountedOn !== status) {
      statusPrimaryEl = status.querySelector?.('[data-r8-nav="primary"]') ?? null;
      statusSecondaryEl = status.querySelector?.('[data-r8-nav="secondary"]') ?? null;
      if (!statusPrimaryEl) {
        statusPrimaryEl = doc.createElement('span');
        statusPrimaryEl.setAttribute?.('data-r8-nav', 'primary');
        if (statusPrimaryEl.dataset) statusPrimaryEl.dataset.r8Nav = 'primary';
      }
      if (!statusSecondaryEl) {
        statusSecondaryEl = doc.createElement('span');
        statusSecondaryEl.setAttribute?.('data-r8-nav', 'secondary');
        if (statusSecondaryEl.dataset) statusSecondaryEl.dataset.r8Nav = 'secondary';
      }
      statusSepNode = typeof doc.createTextNode === 'function' ? doc.createTextNode('') : null;
      const children = statusSepNode ? [statusPrimaryEl, statusSepNode, statusSecondaryEl] : [statusPrimaryEl, statusSecondaryEl];
      if (typeof status.replaceChildren === 'function') {
        status.replaceChildren(...children);
      } else {
        status.textContent = '';
        for (const child of children) status.appendChild(child);
      }
      statusMountedOn = status;
    }
    write(statusPrimaryEl, nextPrimary);
    visible(statusPrimaryEl, Boolean(nextPrimary));
    if (statusSepNode) {
      const sep = nextPrimary && nextSecondary ? ' ' : '';
      if (statusSepNode.nodeValue !== sep) statusSepNode.nodeValue = sep;
    }
    write(statusSecondaryEl, nextSecondary);
    visible(statusSecondaryEl, Boolean(nextSecondary));
    attribute(status, 'data-r8-nav-layout', nextSecondary ? 'two-line' : (nextPrimary ? 'single-line' : ''));
  };
  const syncPickupMarker = (route, target) => {
    const point = route && target?.point ? target.point : null;
    const nextKey = point ? `${route.routeId}:${point.x}:${point.y ?? ''}:${point.z}` : null;
    if (nextKey === lastPickupMarkerKey) return;
    lastPickupMarkerKey = nextKey;
    try {
      onPickupMarkerChange(point ? {
        routeId: route.routeId,
        name: route.name,
        point: { x: point.x, y: point.y, z: point.z, radius: point.radius ?? 4 },
      } : null);
    } catch {
      // Keep HUD updates resilient if optional marker callback throws.
    }
  };
  const syncDeliveryMarker = payload => {
    const nextKey = payload?.point
      ? `${payload.kind}:${payload.routeId}:${payload.runId ?? ''}:${payload.point.x}:${payload.point.y ?? ''}:${payload.point.z}:${payload.deliveryStage ?? ''}`
      : null;
    if (nextKey === lastDeliveryMarkerKey) return;
    lastDeliveryMarkerKey = nextKey;
    try {
      onDeliveryMarkerChange(payload ?? null);
    } catch {
      // Keep HUD updates resilient if optional marker callback throws.
    }
  };
  const listen = (node, fn) => node?.addEventListener('click', fn, {signal: listeners.signal});
  const visible = (node, show) => { if (node && node.hidden === show) node.hidden = !show; };
  const attribute = (node, name, value) => {
    if (typeof node?.setAttribute !== 'function') return;
    if (typeof node.getAttribute !== 'function' || node.getAttribute(name) !== value) node.setAttribute(name, value);
  };
  listen(toggle, () => { expanded = !expanded; update(lastState); });
  listen(direction, () => { directionHidden = !directionHidden; update(lastState); });
  listen(cancel, () => {
    if (!runId) return;
    submittingAction = null;
    retryCompleteFailed = false;
    if (localDeliveryFeedback?.state === 'success' || localDeliveryFeedback?.state === 'error') localDeliveryFeedback = null;
    void onDeliveryAction('cancel', runId);
  });
  listen(action, () => {
    if (!deliveryAction || !runId || submittingAction || action?.disabled) return;
    const activeAction = deliveryAction;
    const activeRunId = runId;
    const currentDelivery = getDeliveryState();
    const activeRouteId = currentDelivery?.run?.routeId ?? null;
    let task;
    try {
      task = onDeliveryAction(activeAction, activeRunId, { runId: activeRunId, routeId: activeRouteId });
    } catch {
      retryCompleteFailed = activeAction === 'complete';
      localDeliveryFeedback = {
        state: 'error',
        routeId: activeRouteId,
        runId: activeRunId,
        text: activeAction === 'retry'
          ? pickupLocaleText('途经点重试失败，请再试一次。', 'Checkpoint retry failed. Please try again.')
          : pickupLocaleText('交货结算失败，请重试。', 'Delivery settlement failed. Please retry.'),
      };
      update(lastState);
      return;
    }
    const applyActionOutcome = (result) => {
      if (result && typeof result === 'object' && result.ok === false) {
        retryCompleteFailed = activeAction === 'complete';
        localDeliveryFeedback = {
          state: 'error',
          routeId: result.routeId ?? activeRouteId,
          runId: result.runId ?? activeRunId,
          text: result.code
            ? formatEconomyError(result.code)
            : pickupLocaleText('交货结算失败，请重试。', 'Delivery settlement failed. Please retry.'),
        };
      } else if (result && typeof result === 'object' && result.ok === true) {
        retryCompleteFailed = false;
        if (localDeliveryFeedback?.state === 'error' || activeAction === 'complete') localDeliveryFeedback = null;
      }
    };
    if (task && typeof task.then === 'function') {
      submittingAction = activeAction;
      retryCompleteFailed = false;
      update(lastState);
      void task.then(result => {
        if (submittingAction === activeAction) submittingAction = null;
        applyActionOutcome(result);
        update(lastState);
      }, () => {
        if (submittingAction === activeAction) submittingAction = null;
        retryCompleteFailed = activeAction === 'complete';
        localDeliveryFeedback = {
          state: 'error',
          routeId: activeRouteId,
          runId: activeRunId,
          text: activeAction === 'retry'
            ? pickupLocaleText('途经点重试失败，请再试一次。', 'Checkpoint retry failed. Please try again.')
            : pickupLocaleText('交货结算失败，请重试。', 'Delivery settlement failed. Please retry.'),
        };
        update(lastState);
      });
    } else if (task && typeof task === 'object' && Object.hasOwn(task, 'ok')) {
      applyActionOutcome(task);
      update(lastState);
    }
  });
  listen(offers, event => {
    const resumeNavBtn = event.target.closest?.('[data-delivery-action="resume-nav"]');
    if (resumeNavBtn?.dataset?.deliveryAction === 'resume-nav') {
      try {
        void onDeliveryAction('resume-nav');
      } catch {
        // Keep local HUD resilient if optional host hook fails.
      }
      update(lastState);
      return;
    }
    const clearLocateBtn = event.target.closest?.('[data-delivery-action="clear-locate"]');
    if (clearLocateBtn?.dataset?.deliveryAction === 'clear-locate') {
      locatedRouteId = null;
      localDeliveryFeedback = null;
      try {
        void onDeliveryAction('clear-locate');
      } catch {
        // Keep local clear even if optional host hook fails.
      }
      update(lastState);
      return;
    }
    const button = event.target.closest('[data-delivery-route]');
    if (!button || button.disabled || pendingDeliveryRoute) return;
    const routeId = button.dataset.deliveryRoute;
    const pickupState = button.dataset.deliveryPickup;
    if (pickupState === 'loading') {
      localDeliveryFeedback = { state: 'pending', routeId, runId: null, text: t('配送模块加载中，请稍候…') };
      update(lastState);
      return;
    }
    if (pickupState === 'far') {
      locatedRouteId = routeId;
      const route = getDeliveryRoute(routeId);
      const location = lastState ? getPlayerLocation(lastState) : null;
      const pickupInfo = route && lastState ? deliveryPickupTarget(lastState, route, { location }) : null;
      const dirSummary = pickupInfo
        ? [pickupInfo.relativeDirection && t(pickupInfo.relativeDirection), t(pickupInfo.label), `直线 ${formatDistance(pickupInfo.distance)}`].filter(Boolean).join(' · ')
        : '';
      const text = getLocale() === 'en'
        ? (pickupInfo
          ? `Navigating to ${t(route.name)} pickup (${pickupInfo.primaryLine}). Accept on arrival.${pickupInfo.levelHint ? ` ${pickupInfo.levelHint}.` : ''}`
          : route ? `Navigating to ${t(route.name)} pickup. Accept on arrival.` : 'Navigating to pickup. Accept on arrival.')
        : (pickupInfo
          ? message`已导航到${t(route.name)}取货点（${dirSummary}），到达后接单。${pickupInfo.levelHint ? ` ${pickupInfo.levelHint}。` : ''}`
          : route ? message`已导航到${t(route.name)}取货点，到达后接单。` : t('已导航到取货点，到达后接单。'));
      localDeliveryFeedback = { state: 'located', routeId, runId: null, text };
      update(lastState);
      try {
        void onDeliveryAction('locate', routeId);
      } catch {
        // Keep local navigation feedback even if optional host locate hook fails.
      }
      return;
    }
    pendingDeliveryRoute = routeId;
    localDeliveryFeedback = { state: 'pending', routeId, runId: null, text: t('正在接单…') };
    update(lastState);
    let task;
    try {
      task = onDeliveryAction('begin', routeId);
    } catch {
      pendingDeliveryRoute = null;
      localDeliveryFeedback = { state: 'error', routeId, runId: null, text: t('接单失败，请稍后重试。') };
      update(lastState);
      return;
    }
    if (task && typeof task.then === 'function') {
      void task.then(result => {
        if (pendingDeliveryRoute === routeId) pendingDeliveryRoute = null;
        if (result && typeof result === 'object') {
          if (result.ok) {
            const route = getDeliveryRoute(routeId);
            localDeliveryFeedback = {
              state: 'success',
              routeId,
              runId: null,
              text: route ? message`已接单：${t(route.name)}，按指引前往配送。` : t('已接单，按指引前往配送。'),
            };
          } else {
            localDeliveryFeedback = {
              state: 'error',
              routeId,
              runId: null,
              text: result.code ? formatEconomyError(result.code) : t('接单失败，请稍后重试。'),
            };
          }
        } else {
          localDeliveryFeedback = null;
        }
        update(lastState);
      }, () => {
        if (pendingDeliveryRoute === routeId) pendingDeliveryRoute = null;
        localDeliveryFeedback = { state: 'error', routeId, runId: null, text: t('接单失败，请稍后重试。') };
        update(lastState);
      });
    } else {
      pendingDeliveryRoute = null;
      if (task && typeof task === 'object' && Object.hasOwn(task, 'ok')) {
        if (task.ok) {
          const route = getDeliveryRoute(routeId);
          localDeliveryFeedback = {
            state: 'success',
            routeId,
            runId: null,
            text: route ? message`已接单：${t(route.name)}，按指引前往配送。` : t('已接单，按指引前往配送。'),
          };
        } else {
          localDeliveryFeedback = {
            state: 'error',
            routeId,
            runId: null,
            text: task.code ? formatEconomyError(task.code) : t('接单失败，请稍后重试。'),
          };
        }
      } else {
        localDeliveryFeedback = null;
      }
      update(lastState);
    }
  });
  listen(challengeAction, () => {
    if (!challenge) return;
    if (['invited','staging','racing'].includes(challenge.status)) {
      void onRideChallengeAction('cancel', challenge.challengeId);
    } else {
      dismissedChallenge = challenge.challengeId;
      update(lastState);
    }
  });
  function update(state) {
    lastState = state;
    const riding = state?.mobility?.mode === 'ride' && !state.photoMode && !state.inTransit;
    visible(el('touch-brake'), Boolean(riding));
    visible(el('touch-wheelie'), Boolean(riding && state.mobility.vehicleKind === 'scooter'));
    const delivery = getDeliveryState();
    const {run, route = resolveDeliveryRouteForRun(run?.routeId, run)} = delivery ?? {};
    const active = run?.status === 'active';
    const rawCompleted = delivery?.completed ?? null;
    const nowClockMs = globalThis.performance?.now?.() ?? Date.now();
    const completed = rawCompleted && (!Number.isFinite(rawCompleted.expiresAtMs) || nowClockMs < rawCompleted.expiresAtMs)
      ? rawCompleted
      : null;
    const navigationSuppressed = Boolean(delivery?.navigationSuppressed || delivery?.activeNavSource === 'place');
    const insidePhone = Boolean(board?.closest?.('#smartphone-shell') || board?.parentElement?.id === 'phone-app-content');
    const nextRunId = active ? run.runId : null;
    if (active) locatedRouteId = null;
    else if (delivery?.locatedRouteId && locatedRouteId !== delivery.locatedRouteId) locatedRouteId = delivery.locatedRouteId;
    else if (delivery && Object.hasOwn(delivery, 'locatedRouteId') && !delivery.locatedRouteId && localDeliveryFeedback?.state === 'located') {
      locatedRouteId = null;
      localDeliveryFeedback = null;
    }
    if (runId !== nextRunId) {
      if (el('delivery-details')?.contains?.(doc.activeElement)) toggle?.focus();
      expanded = false;
      directionHidden = false;
      submittingAction = null;
      retryCompleteFailed = false;
      const previousRunId = runId;
      runId = nextRunId;
      if (active) {
        if (localDeliveryFeedback?.state === 'error') {
          localDeliveryFeedback = null;
        } else if (localDeliveryFeedback?.state === 'success') {
          const sameRoute = !localDeliveryFeedback.routeId || !run.routeId || localDeliveryFeedback.routeId === run.routeId;
          const sameRun = !localDeliveryFeedback.runId || localDeliveryFeedback.runId === run.runId;
          if (sameRoute && sameRun) {
            localDeliveryFeedback = { ...localDeliveryFeedback, runId: run.runId, routeId: run.routeId ?? localDeliveryFeedback.routeId };
          } else {
            localDeliveryFeedback = null;
          }
        }
      } else if (previousRunId && (localDeliveryFeedback?.state === 'success' || localDeliveryFeedback?.state === 'error')) {
        localDeliveryFeedback = null;
      }
    } else if (active && localDeliveryFeedback?.state === 'success') {
      const sameRoute = !localDeliveryFeedback.routeId || !run.routeId || localDeliveryFeedback.routeId === run.routeId;
      const sameRun = !localDeliveryFeedback.runId || localDeliveryFeedback.runId === run.runId;
      if (sameRoute && sameRun) {
        if (!localDeliveryFeedback.runId) {
          localDeliveryFeedback = { ...localDeliveryFeedback, runId: run.runId, routeId: run.routeId ?? localDeliveryFeedback.routeId };
        }
      } else {
        localDeliveryFeedback = null;
      }
    }
    if (!pendingDeliveryRoute && localDeliveryFeedback?.state === 'success' && (completed || (!active && localDeliveryFeedback.runId))) {
      localDeliveryFeedback = null;
    }
    const rawOffers = delivery?.offers ?? [];
    const availableOffers = rawOffers.length > 1
      ? [...rawOffers].sort((a, b) => {
          const da = Number.isFinite(a.pickupDistance) ? a.pickupDistance : Infinity;
          const db = Number.isFinite(b.pickupDistance) ? b.pickupDistance : Infinity;
          return da - db;
        })
      : rawOffers;
    const locatedRoute = !active && locatedRouteId ? resolveDeliveryRouteForRun(locatedRouteId) : null;
    const stageState = resolveDeliveryStageState(delivery, route);
    board?.toggleAttribute?.('data-delivery-idle', !active && !completed && !delivery?.errorCode && !locatedRoute);
    attribute(board, 'data-delivery-stage', stageState.stage);
    attribute(board, 'data-delivery-run-id', active && run?.runId ? String(run.runId) : '');
    attribute(board, 'data-delivery-route-id', active && route?.routeId ? String(route.routeId) : (locatedRoute?.routeId ? String(locatedRoute.routeId) : ''));
    const boardTargetNode = active && route
      ? (route.checkpoints?.[run.nextCheckpoint] ?? route.checkpoints?.at(-1) ?? null)
      : (locatedRoute?.pickup ?? null);
    const boardTargetId = boardTargetNode?.sourceNodeId ?? boardTargetNode?.nodeId ?? '';
    attribute(board, 'data-target-id', boardTargetId !== '' ? String(boardTargetId) : '');
    const background = navigationSuppressed && Boolean(active || locatedRoute);
    const stowed = background && !insidePhone;
    const showAlert = stowed && Boolean(delivery?.errorCode || localDeliveryFeedback?.state === 'error' || retryCompleteFailed);
    visible(board, stowed ? showAlert : Boolean(insidePhone || active || availableOffers.length || delivery?.errorCode || completed || delivery?.notice || localDeliveryFeedback?.text || locatedRoute));
    visible(toggle, !stowed);
    visible(offers, !stowed);
    const handoffPanelVisible = Boolean(active && (stageState.autoRevealDetails || submittingAction || retryCompleteFailed));
    const showDetails = stowed ? showAlert : insidePhone || expanded || handoffPanelVisible;
    visible(el('delivery-details'), showDetails);
    attribute(toggle, 'aria-expanded', String(showDetails));
    const emptyPhone = !active && insidePhone && !availableOffers.length;
    const canGuide = emptyPhone && Number.isFinite(state?.x) && Number.isFinite(state?.z);
    const playerLocation = (locatedRoute || canGuide) && !active && state ? getPlayerLocation(state) : null;
    const travel = getTravelState(state);
    const stageSnapshot = delivery?.stageSnapshot ?? delivery?.targetSnapshot ?? null;
    const activeTarget = active ? deliveryHudTarget(state, run, route, { travel, stageSnapshot }) : null;
    const target = navigationSuppressed
      ? null
      : (active && !directionHidden
        ? activeTarget
        : (locatedRoute && !directionHidden ? deliveryPickupTarget(state, locatedRoute, { location: playerLocation, travel }) : null));
    syncPickupMarker(!navigationSuppressed && !active && !directionHidden ? locatedRoute : null, !active ? target : null);
    if (!navigationSuppressed && active && route) {
      const markerPoint = activeTarget?.point ?? route.checkpoints?.[run.nextCheckpoint] ?? route.checkpoints?.at(-1) ?? null;
      const flavor = delivery?.flavor ?? route?.flavor ?? null;
      syncDeliveryMarker(markerPoint ? {
        kind: activeTarget?.isDropoff || markerPoint === route.checkpoints?.at(-1) ? 'dropoff' : 'waypoint',
        routeId: route.routeId,
        runId: run.runId,
        name: route.name,
        point: { x: markerPoint.x, y: markerPoint.y, z: markerPoint.z, radius: markerPoint.radius ?? 4 },
        deliveryStage: stageState.stage,
        parkProgress: stageState.parkProgress,
        shopName: flavor?.shopName ?? '',
        itemName: flavor?.itemName ?? '',
        dropoffHint: flavor?.dropoffHint ?? '',
      } : null);
    } else if (!navigationSuppressed && !active && !directionHidden && locatedRoute && target?.point) {
      syncDeliveryMarker({
        kind: 'pickup',
        routeId: locatedRoute.routeId,
        runId: null,
        name: locatedRoute.name,
        point: { x: target.point.x, y: target.point.y, z: target.point.z, radius: target.point.radius ?? 4 },
        deliveryStage: 'idle',
        parkProgress: 0,
        shopName: '',
        itemName: '',
        dropoffHint: '',
      });
    } else {
      syncDeliveryMarker(null);
    }
    const status = el('delivery-status');
    // Touch layout keys off the status node itself, even when its parent is hidden.
    const line = stowed ? '' : target?.line ?? (background
      ? t('配送任务在后台静默进行，可随时恢复指引')
      : active && !directionHidden ? t('配送进行中') : completed
        ? message`配送完成，获得 ${completed.reward} ${t(CURRENCY.name)}。` : '');
    const primaryLine = target?.primaryLine ?? line;
    const secondaryLine = target?.secondaryLine ?? '';
    syncStatusNode(status, line, primaryLine, secondaryLine);
    visible(cancel, active && !stowed);
    attribute(cancel, 'data-delivery-priority', 'secondary');
    visible(direction, active && !stowed);
    attribute(direction, 'aria-pressed', String(directionHidden));
    write(direction, t(directionHidden ? '显示配送方向' : '隐藏配送方向'));
    deliveryAction = active ? stageState.actionKind : null;
    const showActionButton = Boolean(active && (stageState.showPrimaryButton || submittingAction || retryCompleteFailed));
    visible(action, showActionButton && !stowed);
    if (action) {
      attribute(action, 'data-delivery-priority', 'primary');
      attribute(action, 'data-delivery-stage', stageState.stage);
      attribute(action, 'data-delivery-submitting', submittingAction ? 'true' : 'false');
      const disabled = Boolean(submittingAction || stageState.primaryDisabled || !deliveryAction);
      if (action.disabled !== disabled) action.disabled = disabled;
      if (submittingAction) attribute(action, 'aria-busy', 'true');
      else action.removeAttribute?.('aria-busy');
      if (cancel && action.parentElement && action.parentElement === cancel.parentElement
          && typeof action.parentElement.insertBefore === 'function' && action.nextElementSibling !== cancel) {
        action.parentElement.insertBefore(action, cancel);
      }
    }
    const actionLabel = submittingAction === 'complete'
      ? pickupLocaleText('提交结算中…', 'Submitting…')
      : submittingAction === 'retry'
        ? pickupLocaleText('重试确认中…', 'Retrying…')
        : (retryCompleteFailed && deliveryAction === 'complete')
          ? pickupLocaleText('重试交货', 'Retry delivery')
          : stageState.primaryLabel;
    write(action, actionLabel);
    const feedback = el('delivery-feedback');
    const feedbackState = pendingDeliveryRoute ? 'pending'
      : submittingAction ? 'pending'
      : delivery?.errorCode ? 'error'
      : localDeliveryFeedback?.state === 'error' ? 'error'
      : delivery?.notice ? 'success'
      : (active && stageState.stageHint) ? stageState.stage
      : localDeliveryFeedback?.state ?? '';
    const feedbackText = pendingDeliveryRoute ? t('正在接单…')
      : submittingAction ? (submittingAction === 'retry'
        ? pickupLocaleText('正在重试确认途经点…', 'Retrying checkpoint confirmation…')
        : pickupLocaleText('正在提交交货结算…', 'Submitting delivery settlement…'))
      : delivery?.errorCode ? formatEconomyError(delivery.errorCode)
      : localDeliveryFeedback?.state === 'error' ? localDeliveryFeedback.text
      : delivery?.notice ? delivery.notice
      : (active && stageState.stageHint) ? stageState.stageHint
      : localDeliveryFeedback?.text ?? '';
    visible(feedback, Boolean(feedbackText));
    write(feedback, feedbackText);
    attribute(feedback, 'data-delivery-feedback-state', feedbackState);
    const resumeNavMarkup = background
      ? `<button type="button" data-delivery-action="resume-nav">${escape(t('恢复配送指引'))}</button>`
      : '';
    const clearLocateMarkup = !active && locatedRoute
      ? `<button type="button" data-delivery-action="clear-locate">${escape(t('取消定位'))}</button>`
      : '';
    let emptyMarkup = emptyPhone ? html`<p>附近暂无可接配送单</p>` : '';
    if (canGuide && playerLocation && !pendingDeliveryRoute) {
      // Rank current interaction points by straight distance, independent of any active route plan.
      let nearest = null;
      let best = Infinity;
      for (const candidate of DELIVERY_INTERACTION_ROUTES) {
        const distance = Math.hypot(candidate.pickup?.x - state.x, candidate.pickup?.z - state.z);
        if (distance < best) {
          nearest = candidate;
          best = distance;
        }
      }
      const info = nearest && deliveryPickupTarget(state, nearest, { location: playerLocation, travel });
      if (Number.isFinite(info?.distance) && Number.isFinite(info.straightDistance)) {
        if (locatedRoute === nearest) {
          emptyMarkup += `<span>${escape(t('已定位最近取货点'))}</span>`;
        } else {
          const bearing = info.relativeDirection
            ? pickupLocaleText(info.relativeDirection, RELATIVE_DIRECTION_EN[info.relativeDirection])
            : t(info.label);
          const summary = [t(nearest.name), bearing, message`直线 ${formatDistance(info.straightDistance)}`].join(' · ');
          emptyMarkup += `<span>${escape(summary)}</span><button type="button" data-delivery-route="${escape(nearest.routeId)}" data-delivery-pickup="far">${escape(t('定位最近取货点'))}</button>`;
        }
      }
    }
    const offerMarkup = !active ? resumeNavMarkup + clearLocateMarkup + (availableOffers.map(offer => {
      const isPending = pendingDeliveryRoute === offer.routeId;
      const isLoading = Boolean(delivery?.loading || offer.pickupState === 'loading');
      const isFar = !isLoading && offer.canPickup === false;
      const busy = Boolean(pendingDeliveryRoute) || isLoading;
      const hasDist = Number.isFinite(offer.pickupDistance);
      const distBadge = hasDist ? `<span class="delivery-offer-dist">${escape(pickupLocaleText(`距取货点 ${formatDistance(offer.pickupDistance)}`, `Pickup ${formatDistance(offer.pickupDistance)}`))}</span>` : '';
      const pricing = formatOfferPricingBadge(offer);
      const pricingBadge = pricing
        ? `<span class="delivery-offer-pricing" data-pricing-status="${escape(pricing.status)}" title="${escape(pricing.title)}">${escape(pricing.label)}</span>`
        : '';
      const displayReward = Number.isSafeInteger(offer.quotedReward)
        ? offer.quotedReward
        : (quoteDeliveryRoute(offer, { cargoTier: offer.cargoTier ?? 'single' })?.reward ?? offer.reward);
      const actionLabel = isPending ? t('接单中…')
        : isLoading ? t('加载中…')
        : isFar ? t('导航到取货点，到达后接单')
        : t('立即接单');
      const pickupAttr = isLoading ? ' data-delivery-pickup="loading"'
        : isFar ? ' data-delivery-pickup="far"'
        : offer.canPickup === true ? ' data-delivery-pickup="ready"'
        : '';
      const routeLengthLabel = pickupLocaleText(`配送全程 ${formatDistance(offer.length)}`, `Route ${formatDistance(offer.length)}`);
      return `<button type="button" class="delivery-offer-card" data-delivery-route="${escape(offer.routeId)}"${pickupAttr}${isPending || isLoading ? ' aria-busy="true"' : ''}${busy ? ' disabled' : ''}>`
        + `<span class="delivery-offer-head"><span class="delivery-offer-title">${escape(t(offer.name))}</span><span class="delivery-offer-reward">¥${escape(displayReward)}</span></span>`
        + `<span class="delivery-offer-meta"><span class="delivery-offer-action">${escape(actionLabel)}</span><span class="delivery-offer-length">${escape(routeLengthLabel)}</span>${distBadge}${pricingBadge}</span>`
        + `</button>`;
    }).join('') || emptyMarkup) : resumeNavMarkup;
    if (offers && offerMarkup !== lastOffers) {
      offers.innerHTML = offerMarkup;
      lastOffers = offerMarkup;
    }
    challenge = getRideChallenge();
    const statusLabel = CHALLENGE_STATUS[challenge?.status];
    const involved = Boolean(challenge?.selfId && challenge.participantIds?.includes(challenge.selfId));
    if (!challenge) acceptedChallenge = null;
    else if (involved && ['staging','racing','finished'].includes(challenge.status)) acceptedChallenge = challenge.challengeId;
    const show = Boolean(statusLabel && involved &&
      (challenge.participantIds[0] === challenge.selfId || acceptedChallenge === challenge.challengeId) &&
      challenge.challengeId !== dismissedChallenge);
    const inviting = challenge?.inviting === true;
    visible(el('ride-challenge'), show || inviting);
    visible(challengeAction, show);
    if (show) {
      const raceRoute = getDeliveryRoute(challenge.route?.id);
      const timeMs = challenge.riders?.find(rider => rider.peerId === challenge.selfId)?.timeMs;
      const result = challenge.status === 'finished' && Number.isFinite(timeMs)
        ? message`${(timeMs / 1000).toFixed(2)} 秒` : '';
      const won = challenge.status === 'finished' && challenge.winnerId === challenge.selfId ? t('你赢了') : '';
      const vehicle = challenge.ride?.kind === 'scooter' ? t('电驴') : challenge.ride?.kind === 'bike' ? t('单车') : '';
      write(el('ride-challenge-status'), [raceRoute && t(raceRoute.name), t(statusLabel), vehicle, result, won].filter(Boolean).join(' · '));
      write(challengeAction, t(['invited','staging','racing'].includes(challenge.status) ? '退出比拼' : '关闭'));
    } else if (inviting) {
      write(el('ride-challenge-status'), t(CHALLENGE_STATUS.invited));
    }
    return target;
  }
  return {
    update,
    dispose: () => {
      syncPickupMarker(null, null);
      syncDeliveryMarker(null);
      listeners.abort();
    },
  };
}

const BUILDING_PLATE_USAGE_LABELS = Object.freeze({
  'mixed-use-office': Object.freeze({ zh: '底层商铺 · 写字楼', en: 'Ground Shops · Office' }),
  'mixed-use': Object.freeze({ zh: '底层商铺 · 住宅', en: 'Ground Shops · Residential' }),
  residential: Object.freeze({ zh: '住宅小区', en: 'Residential' }),
  commercial: Object.freeze({ zh: '商业建筑', en: 'Commercial' }),
  office: Object.freeze({ zh: '写字楼', en: 'Office Tower' }),
  civic: Object.freeze({ zh: '公共建筑', en: 'Civic Building' }),
  historic: Object.freeze({ zh: '历史建筑', en: 'Historic Building' }),
  streetfront: Object.freeze({ zh: '沿街商铺', en: 'Streetfront Shop' }),
});

const cleanPlateText = value => (typeof value === 'string' ? value.trim() : '');

function extractBuildingPlateShops(info, isEn) {
  const rawList = Array.isArray(info.groundFloorShops)
    ? info.groundFloorShops
    : Array.isArray(info.shops)
      ? info.shops
      : Array.isArray(info.tenants)
        ? info.tenants
        : [];
  const seen = new Set();
  const names = [];
  for (const item of rawList) {
    const name = typeof item === 'string'
      ? cleanPlateText(item)
      : isEn
        ? cleanPlateText(item?.nameEn || item?.titleEn || item?.name || item?.title)
        : cleanPlateText(item?.name || item?.title || item?.nameEn || item?.titleEn);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    names.push(name);
  }
  return names;
}

function plateBuildingName(buildingInfo, isEn) {
  return isEn
    ? cleanPlateText(buildingInfo.buildingNameEn || buildingInfo.nameEn || buildingInfo.buildingName || buildingInfo.name)
    : cleanPlateText(buildingInfo.buildingName || buildingInfo.name);
}

export function formatBuildingPlate(buildingInfo, locale = getLocale()) {
  if (!buildingInfo || typeof buildingInfo !== 'object') return null;
  const isEn = locale === 'en';
  const buildingName = plateBuildingName(buildingInfo, isEn);
  const communityName = isEn
    ? cleanPlateText(buildingInfo.communityNameEn || buildingInfo.communityName)
    : cleanPlateText(buildingInfo.communityName);
  const areaName = isEn
    ? cleanPlateText(buildingInfo.areaEn || buildingInfo.districtEn || buildingInfo.area || buildingInfo.district)
    : cleanPlateText(buildingInfo.area || buildingInfo.district);
  const shops = extractBuildingPlateShops(buildingInfo, isEn);

  if (!buildingName && !communityName && !shops.length) return null;

  let title = '';
  let primaryShop = '';
  if (buildingName) {
    const prefix = communityName || areaName;
    title = prefix && !buildingName.includes(prefix) && !prefix.includes(buildingName)
      ? `${prefix} · ${buildingName}`
      : buildingName;
  } else if (communityName) {
    title = areaName && !communityName.includes(areaName) && !areaName.includes(communityName)
      ? `${areaName} · ${communityName}`
      : communityName;
  } else {
    primaryShop = shops[0];
    title = primaryShop;
  }

  const buildingKind = cleanPlateText(buildingInfo.buildingKind || buildingInfo.kind || buildingInfo.category).toLowerCase();
  const upperFloorUsage = cleanPlateText(buildingInfo.upperFloorUsage).toLowerCase();
  const customUsage = isEn
    ? cleanPlateText(buildingInfo.usageLabelEn || buildingInfo.usageLabel)
    : cleanPlateText(buildingInfo.usageLabel);
  let usage = customUsage;
  if (!usage) {
    const usageKey = buildingKind === 'mixed-use' && upperFloorUsage === 'office'
      ? 'mixed-use-office'
      : Object.hasOwn(BUILDING_PLATE_USAGE_LABELS, buildingKind)
        ? buildingKind
        : (shops.length ? 'streetfront' : '');
    const pack = usageKey ? BUILDING_PLATE_USAGE_LABELS[usageKey] : null;
    usage = pack ? (isEn ? pack.en : pack.zh) : '';
  }

  const listedShops = shops.filter(name => name !== primaryShop && name !== buildingName && name !== title);
  let shopsLine = '';
  if (listedShops.length) {
    const preview = listedShops.slice(0, 3).join(' · ');
    const extra = listedShops.length - 3;
    shopsLine = isEn
      ? `Ground floor: ${preview}${extra > 0 ? ` (+${extra})` : ''}`
      : `底商：${preview}${extra > 0 ? ` 等 ${listedShops.length} 家` : ''}`;
  }

  const customInterior = isEn
    ? cleanPlateText(buildingInfo.interiorHintEn || buildingInfo.interiorHint)
    : cleanPlateText(buildingInfo.interiorHint);
  const canEnter = Boolean(buildingInfo.canEnter || buildingInfo.enterable || cleanPlateText(buildingInfo.portalId));
  const interiorLine = customInterior || (canEnter ? (isEn ? 'Interior accessible' : '可进入室内') : '');

  return Object.freeze({
    visible: true,
    title,
    usage,
    shopsLine,
    interiorLine,
    buildingKind: buildingKind || (shops.length ? 'commercial' : ''),
  });
}

function createBuildingPlateElement(doc) {
  if (typeof doc?.createElement !== 'function' || typeof doc?.body?.appendChild !== 'function') return null;
  const plate = doc.createElement('aside');
  plate.id = 'building-plate';
  plate.className = 'building-plate';
  plate.hidden = true;
  plate.setAttribute?.('aria-live', 'polite');
  plate.setAttribute?.('aria-label', '眼前建筑铭牌');
  if (plate.style) {
    Object.assign(plate.style, {
      position: 'fixed',
      top: 'calc(env(safe-area-inset-top, 0px) + 152px)',
      left: '12px',
      bottom: 'auto',
      maxWidth: 'min(320px, calc(100vw - 32px))',
      padding: '4px 10px',
      borderRadius: '12px',
      background: 'linear-gradient(145deg, rgba(20, 18, 15, 0.86), rgba(13, 12, 10, 0.78))',
      border: '1px solid rgba(212, 175, 102, 0.44)',
      boxShadow: '0 10px 28px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(242, 214, 152, 0.16)',
      backdropFilter: 'blur(12px)',
      WebkitBackdropFilter: 'blur(12px)',
      color: '#f4ebd8',
      pointerEvents: 'none',
      zIndex: '18',
      display: 'grid',
      gap: '4px',
      transition: 'opacity 260ms ease',
    });
  }
  const usageEl = doc.createElement('span');
  usageEl.className = 'building-plate-usage';
  if (usageEl.dataset) usageEl.dataset.buildingPlateUsage = '';
  usageEl.hidden = true;
  if (usageEl.style) {
    Object.assign(usageEl.style, {
      fontSize: '11px',
      letterSpacing: '0.06em',
      color: '#d7b46a',
      fontWeight: '600',
    });
  }
  const titleEl = doc.createElement('strong');
  titleEl.className = 'building-plate-title';
  if (titleEl.dataset) titleEl.dataset.buildingPlateTitle = '';
  if (titleEl.style) {
    Object.assign(titleEl.style, {
      fontSize: '15px',
      lineHeight: '1.3',
      color: '#fbf4e4',
      fontWeight: '600',
    });
  }
  const shopsEl = doc.createElement('p');
  shopsEl.className = 'building-plate-shops';
  if (shopsEl.dataset) shopsEl.dataset.buildingPlateShops = '';
  shopsEl.hidden = true;
  if (shopsEl.style) {
    Object.assign(shopsEl.style, {
      margin: '0',
      fontSize: '12px',
      lineHeight: '1.4',
      color: 'rgba(244, 235, 216, 0.82)',
    });
  }
  const interiorEl = doc.createElement('span');
  interiorEl.className = 'building-plate-interior';
  if (interiorEl.dataset) interiorEl.dataset.buildingPlateInterior = '';
  interiorEl.hidden = true;
  if (interiorEl.style) {
    Object.assign(interiorEl.style, {
      fontSize: '11px',
      color: '#e5c98a',
    });
  }
  plate.appendChild?.(usageEl);
  plate.appendChild?.(titleEl);
  plate.appendChild?.(shopsEl);
  plate.appendChild?.(interiorEl);
  doc.body.appendChild(plate);
  return plate;
}

export const AUDIO_STORAGE_KEY = 'block-changsha-audio-v1';

export const LIFE_PRIMARY_ENTRIES = Object.freeze([
  'inventory-button',
  'shop-button',
  'bike-button',
  'bell-button',
  'friends-button',
  'hud-sound-button',
  'settings-button',
  'help-button',
]);

export const OPTIONAL_VISITOR_TOOLS = Object.freeze([
  'tasks-button',
  'journey-button',
  'camera-button',
  'album-button',
  'guide-button',
  'touch-photo',
]);

const HELD_KIND_LABELS = Object.freeze({
  food: '手持小吃',
  drink: '手持饮品',
  tea: '手持热茶',
  toy: '手持玩具',
  'fishing-rod': '手持鱼竿',
  fish: '手持渔获',
});

export function resolveHudViewportLayout({ width, height, coarsePointer = false } = {}) {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 1280;
  const safeHeight = Number.isFinite(height) && height > 0 ? height : 720;
  let mode = 'desktop';
  if (safeWidth <= 520) mode = 'narrow';
  else if (safeHeight <= 500 && safeWidth > safeHeight) mode = 'landscape';
  return Object.freeze({
    mode,
    width: safeWidth,
    height: safeHeight,
    compact: mode !== 'desktop',
    touchFriendly: Boolean(coarsePointer || mode !== 'desktop'),
  });
}

export function organizeLifeControls(state = {}) {
  const riding = state?.mobility?.mode === 'ride';
  const heldKind = typeof state?.held?.kind === 'string' && state.held.kind ? state.held.kind : '';
  const hasDelivery = state?.delivery?.run?.status === 'active';
  const layout = resolveHudViewportLayout(state?.viewport);

  let primaryOrder;
  if (riding) {
    primaryOrder = [
      'bike-button',
      'bell-button',
      'hud-sound-button',
      'inventory-button',
      'shop-button',
      'friends-button',
      'settings-button',
      'help-button',
    ];
  } else if (heldKind) {
    primaryOrder = [
      'inventory-button',
      'hud-sound-button',
      'shop-button',
      'bike-button',
      'bell-button',
      'friends-button',
      'settings-button',
      'help-button',
    ];
  } else {
    primaryOrder = [
      'inventory-button',
      'shop-button',
      'hud-sound-button',
      'friends-button',
      'bike-button',
      'bell-button',
      'settings-button',
      'help-button',
    ];
  }

  const keepVisibleIds = riding
    ? ['bike-button', 'bell-button', 'hud-sound-button', 'inventory-button', 'settings-button']
    : ['inventory-button', 'hud-sound-button', 'settings-button'];
  const compactLabelIds = primaryOrder.filter(id => !keepVisibleIds.includes(id));
  const heldCue = heldKind
    ? t(Object.hasOwn(HELD_KIND_LABELS, heldKind) ? HELD_KIND_LABELS[heldKind] : '手持物品')
    : '';

  return Object.freeze({
    layout,
    riding,
    heldKind,
    heldCue,
    hasDelivery,
    primaryOrder: Object.freeze(primaryOrder),
    keepVisibleIds: Object.freeze(keepVisibleIds),
    compactLabelIds: Object.freeze(compactLabelIds),
    secondaryTools: OPTIONAL_VISITOR_TOOLS,
  });
}

export function syncLifeToolbar(doc, state = {}) {
  const plan = organizeLifeControls(state);
  const toolbar = doc?.getElementById?.('toolbar');
  if (!toolbar) return plan;

  if (toolbar.dataset) {
    if (toolbar.dataset.hudLayout !== plan.layout.mode) toolbar.dataset.hudLayout = plan.layout.mode;
    if (plan.heldKind) {
      if (toolbar.dataset.heldKind !== plan.heldKind) toolbar.dataset.heldKind = plan.heldKind;
    } else if (Object.hasOwn(toolbar.dataset, 'heldKind')) {
      delete toolbar.dataset.heldKind;
    }
  }

  for (const id of LIFE_PRIMARY_ENTRIES) {
    const button = doc.getElementById?.(id);
    if (!button?.dataset) continue;
    const priority = plan.keepVisibleIds.includes(id) ? 'primary' : 'secondary';
    const compact = plan.compactLabelIds.includes(id) ? 'hide-label' : 'keep';
    if (button.dataset.lifePriority !== priority) button.dataset.lifePriority = priority;
    if (button.dataset.lifeCompact !== compact) button.dataset.lifeCompact = compact;
  }

  const inventoryButton = doc.getElementById?.('inventory-button');
  if (inventoryButton) {
    if (inventoryButton.dataset) {
      if (plan.heldKind) {
        if (inventoryButton.dataset.heldKind !== plan.heldKind) inventoryButton.dataset.heldKind = plan.heldKind;
      } else if (Object.hasOwn(inventoryButton.dataset,'heldKind')) delete inventoryButton.dataset.heldKind;
    }
    const label = plan.heldCue ? `${t('背包')} · ${plan.heldCue}` : t('背包');
    if (typeof inventoryButton.setAttribute === 'function') {
      if (inventoryButton.getAttribute?.('aria-label') !== label) inventoryButton.setAttribute('aria-label', label);
      if (inventoryButton.getAttribute?.('title') !== label) inventoryButton.setAttribute('title', label);
    }
  }

  return plan;
}

function resolveDefaultStorage(explicitStorage) {
  if (explicitStorage !== undefined) return explicitStorage;
  try {
    return globalThis?.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readSavedAudioPreferences(storage, key = AUDIO_STORAGE_KEY) {
  try {
    const resolvedStorage = resolveDefaultStorage(storage);
    if (!resolvedStorage || typeof resolvedStorage.getItem !== 'function') return null;
    const raw = resolvedStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function persistAudioPreferences(audio, storage, key = AUDIO_STORAGE_KEY) {
  if (!audio || typeof audio.preferences !== 'function') return { ok: false, error: null };
  try {
    const resolvedStorage = resolveDefaultStorage(storage);
    if (!resolvedStorage || typeof resolvedStorage.setItem !== 'function') return { ok: false, error: null };
    resolvedStorage.setItem(key, JSON.stringify(audio.preferences()));
    return { ok: true, error: null };
  } catch (error) {
    return { ok: false, error };
  }
}

export function formatAudioControlState(audio) {
  let evidence = null;
  let pref = null;
  let sfx = 0.65;
  try {
    evidence = audio?.evidence?.() ?? null;
    pref = evidence?.preferences ?? audio?.preferences?.() ?? null;
    if (typeof audio?.sfxVolume === 'function') sfx = audio.sfxVolume();
    else if (Number.isFinite(evidence?.sfxVolume)) sfx = evidence.sfxVolume;
    else if (Number.isFinite(pref?.sfxVolume)) sfx = pref.sfxVolume;
    else if (Number.isFinite(pref?.volume)) sfx = pref.volume;
  } catch {
    return {
      enabled: false,
      volume: 0.35,
      sfxVolume: 0.65,
      musicVolume: 0.4,
      active: false,
      issue: 'unavailable',
      needsUnlock: false,
      state: 'unavailable',
      hudLabel: t('声音：暂不可用'),
      settingsLabel: t('环境声与音乐：关闭'),
      statusText: t('环境声不可用'),
    };
  }

  const enabled = pref?.enabled === true;
  const volume = Number.isFinite(pref?.volume) ? clamp01(pref.volume) : 0.35;
  const sfxVolume = Number.isFinite(sfx) ? clamp01(sfx) : 0.65;
  const musicVolume = Number.isFinite(pref?.musicVolume) ? clamp01(pref.musicVolume) : 0.4;
  const active = Boolean(evidence?.active);
  const issue = evidence?.ambienceIssue ?? null;
  let needsUnlock = false;
  try { needsUnlock = Boolean(audio?.needsUnlock?.()); } catch { needsUnlock = false; }

  const allZero = volume === 0 && sfxVolume === 0 && musicVolume === 0;
  let state = 'off';
  let hudLabel = t('声音：关闭');
  let statusText = t('开启后随所在环境自然变化');

  if (enabled) {
    if (issue === 'unavailable') {
      state = 'unavailable';
      hudLabel = t('声音：暂不可用');
      statusText = t('环境声不可用');
    } else if (issue === 'blocked' || needsUnlock) {
      state = 'blocked';
      hudLabel = t('声音：点击恢复');
      statusText = t('点击或按键后重试环境声');
    } else if (allZero) {
      state = 'muted';
      hudLabel = t('声音：已静音');
      statusText = t('已静音');
    } else {
      state = 'on';
      hudLabel = t('声音：开启');
      statusText = active ? t(evidence?.scene?.label || '室外') : t('已暂停');
    }
  }

  return {
    enabled,
    volume,
    sfxVolume,
    musicVolume,
    active,
    issue,
    needsUnlock,
    state,
    hudLabel,
    settingsLabel: t('环境声与音乐：') + (enabled ? t('开启') : t('关闭')),
    statusText,
  };
}

export function syncAudioControlElements(doc, audio) {
  const snapshot = formatAudioControlState(audio);
  if (!doc || typeof doc.getElementById !== 'function') return snapshot;
  const setText = (id, value) => {
    const node = doc.getElementById(id);
    if (node && node.textContent !== value) node.textContent = value;
  };
  const setRange = (id, valueId, fraction) => {
    const pct = Math.round(clamp01(fraction) * 100);
    const input = doc.getElementById(id);
    if (input && input.value !== String(pct)) input.value = String(pct);
    setText(valueId, `${pct}%`);
  };

  const setAttribute = (node, key, value) => {
    if (node.getAttribute?.(key) !== value) node.setAttribute?.(key, value);
  };
  const hudSound = doc.getElementById('hud-sound-button');
  if (hudSound) {
    setAttribute(hudSound, 'aria-checked', String(snapshot.enabled));
    setAttribute(hudSound, 'aria-label', snapshot.hudLabel);
    setAttribute(hudSound, 'title', snapshot.hudLabel);
    if (hudSound.dataset && hudSound.dataset.soundState !== snapshot.state) hudSound.dataset.soundState = snapshot.state;
  }

  const phoneSound = doc.getElementById('phone-sound-button');
  if (phoneSound) {
    setText('phone-sound-button', snapshot.hudLabel);
    setAttribute(phoneSound, 'aria-pressed', String(snapshot.enabled));
    if (phoneSound.dataset && phoneSound.dataset.soundState !== snapshot.state) phoneSound.dataset.soundState = snapshot.state;
  }

  const settingsSound = doc.getElementById('sound-button');
  if (settingsSound) {
    setText('sound-button', snapshot.settingsLabel);
    setAttribute(settingsSound, 'aria-checked', String(snapshot.enabled));
  }

  setRange('sound-volume', 'sound-volume-value', snapshot.volume);
  setRange('sfx-volume', 'sfx-volume-value', snapshot.sfxVolume);
  setRange('music-volume', 'music-volume-value', snapshot.musicVolume);
  setText('sound-status', snapshot.statusText);
  return snapshot;
}

export function bindAudioControls({
  doc = globalThis.document,
  audio,
  storage,
  storageKey = AUDIO_STORAGE_KEY,
  onSync = null,
  onPersistError = null,
} = {}) {
  const resolvedStorage = resolveDefaultStorage(storage);
  const controller = new AbortController();
  const signal = controller.signal;
  const sync = () => {
    const snapshot = syncAudioControlElements(doc, audio);
    try { onSync?.(snapshot); } catch { /* Listener failure must not break audio UI sync. */ }
    return snapshot;
  };
  const persist = () => {
    const result = persistAudioPreferences(audio, resolvedStorage, storageKey);
    if (!result.ok && result.error) {
      try { onPersistError?.(result.error); } catch { /* Ignore callback failure. */ }
    }
    return result;
  };

  async function toggle({ gesture = true } = {}) {
    if (!audio) return sync();
    try {
      // CityAudio sets intent before resume() settles. A blocked retry keeps enabled=true.
      const pending = typeof audio.toggleSound === 'function'
        ? audio.toggleSound({ gesture })
        : audio.setEnabled?.(!audio.preferences?.()?.enabled, { gesture });
      persist();
      sync();
      await pending;
    } catch {
      /* Audio context failures degrade gracefully without uncaught errors. */
    }
    return sync();
  }

  async function setVolume(value) {
    if (!audio) return sync();
    try { await audio.setVolume?.(clamp01(value)); } catch { /* Graceful degradation. */ }
    persist();
    return sync();
  }

  async function setSfxVolume(value) {
    if (!audio) return sync();
    try { await audio.setSfxVolume?.(clamp01(value)); } catch { /* Graceful degradation. */ }
    persist();
    return sync();
  }

  async function setMusicVolume(value) {
    if (!audio) return sync();
    try { await audio.setMusicVolume?.(clamp01(value)); } catch { /* Graceful degradation. */ }
    persist();
    return sync();
  }

  const bind = (id, eventName, handler) => {
    const el = doc?.getElementById?.(id);
    if (el && typeof el.addEventListener === 'function') {
      el.addEventListener(eventName, handler, { signal });
    }
  };

  bind('hud-sound-button', 'click', () => { void toggle({ gesture: true }); });
  bind('sound-button', 'click', () => { void toggle({ gesture: true }); });
  bind('sound-volume', 'input', event => { void setVolume(Number(event.target?.value) / 100); });
  bind('sfx-volume', 'input', event => { void setSfxVolume(Number(event.target?.value) / 100); });
  bind('music-volume', 'input', event => { void setMusicVolume(Number(event.target?.value) / 100); });

  const unsubscribe = typeof audio?.onStateChange === 'function'
    ? audio.onStateChange(() => { sync(); })
    : () => {};

  sync();

  return {
    toggle,
    sync,
    setVolume,
    setSfxVolume,
    setMusicVolume,
    dispose() {
      controller.abort();
      unsubscribe();
    },
  };
}

export function computeMinimapNextTurn(routePoints, playerPos, { minTurnDeg = 28, maxLookaheadMeters = 180 } = {}) {
  if (!Array.isArray(routePoints) || routePoints.length < 3) return null;
  if (!playerPos || !Number.isFinite(playerPos.x) || !Number.isFinite(playerPos.z)) return null;
  const readPt = pt => (Array.isArray(pt) ? { x: pt[0], z: pt[1] } : pt);
  let nearestIdx = 0;
  let nearestDist = Infinity;
  for (let i = 0; i < routePoints.length - 1; i += 1) {
    const a = readPt(routePoints[i]);
    const b = readPt(routePoints[i + 1]);
    if (!Number.isFinite(a?.x) || !Number.isFinite(a?.z) || !Number.isFinite(b?.x) || !Number.isFinite(b?.z)) continue;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const lenSq = dx * dx + dz * dz;
    const proj = lenSq > 1e-6 ? Math.max(0, Math.min(1, ((playerPos.x - a.x) * dx + (playerPos.z - a.z) * dz) / lenSq)) : 0;
    const d = Math.hypot(playerPos.x - (a.x + proj * dx), playerPos.z - (a.z + proj * dz));
    if (d < nearestDist) {
      nearestDist = d;
      nearestIdx = i;
    }
  }
  const minTurnRad = (minTurnDeg * Math.PI) / 180;
  let walked = 0;
  for (let i = Math.max(1, nearestIdx + 1); i < routePoints.length - 1; i += 1) {
    const prev = readPt(routePoints[i - 1]);
    const curr = readPt(routePoints[i]);
    const next = readPt(routePoints[i + 1]);
    if (!Number.isFinite(prev?.x) || !Number.isFinite(curr?.x) || !Number.isFinite(next?.x)) continue;
    const vx1 = curr.x - prev.x;
    const vz1 = curr.z - prev.z;
    const vx2 = next.x - curr.x;
    const vz2 = next.z - curr.z;
    const len1 = Math.hypot(vx1, vz1);
    const len2 = Math.hypot(vx2, vz2);
    walked += i === nearestIdx + 1 ? Math.hypot(curr.x - playerPos.x, curr.z - playerPos.z) : len1;
    if (walked > maxLookaheadMeters) break;
    if (len1 < 1e-3 || len2 < 1e-3) continue;
    const cross = (vx1 * vz2 - vz1 * vx2) / (len1 * len2);
    const dot = Math.max(-1, Math.min(1, (vx1 * vx2 + vz1 * vz2) / (len1 * len2)));
    const angleRad = Math.atan2(cross, dot);
    if (Math.abs(angleRad) >= minTurnRad) {
      const turn = Math.abs(angleRad) >= (140 * Math.PI) / 180 ? 'u-turn' : (angleRad > 0 ? 'right' : 'left');
      return {
        x: curr.x,
        z: curr.z,
        angleRad,
        headingRad: Math.atan2(vz2, vx2),
        turn,
        distanceMeters: Math.round(walked),
      };
    }
  }
  return null;
}

function miniRectsOverlap(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function pointToSegmentDist(px, py, segment) {
  const [[ax, ay], [bx, by]] = segment;
  const dx = bx - ax, dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-8) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function normalizeStreetMiniPlaces(places) {
  if (!Array.isArray(places) || !places.length) return [];
  const out = [];
  for (const p of places) {
    if (!p?.id || !Number.isFinite(p.world?.x) || !Number.isFinite(p.world?.z)) continue;
    if (!p.kind && (p.vehicleKind === 'shared-bike' || p.vehicleKind === 'shared-ebike')) {
      out.push({ ...p, kind: p.vehicleKind === 'shared-bike' ? 'bike-dock' : 'scooter-dock' });
    } else {
      out.push(p);
    }
  }
  return out;
}

function resolveMinimapPoisAndMetro({ visiblePois, trackedId, exits, project, size, protectedRects, protectedSegments }) {
  const countExits = list => list.reduce((sum, m) => sum + (m.exitIds?.length ?? 1), 0);
  const baseline = layoutMetroMarkers(exits, {
    project, width: size, height: size, protectedRects, protectedSegments,
  });
  if (!visiblePois.length) return { visiblePois, metroMarkers: baseline };
  const ordinary = visiblePois.filter(item => item.poi.id !== trackedId);
  if (!ordinary.length) return { visiblePois, metroMarkers: baseline };
  const iconRect = item => centeredMapRect(item.x, item.y, 16, 16);
  const withPois = layoutMetroMarkers(exits, {
    project,
    width: size,
    height: size,
    protectedRects: [...protectedRects, ...ordinary.map(iconRect)],
    protectedSegments,
  });
  const baseCount = countExits(baseline);
  const overlapsPlacedMetro = item => withPois.some(m => miniRectsOverlap(iconRect(item), m.rect));
  if (countExits(withPois) >= baseCount && !ordinary.some(overlapsPlacedMetro)) {
    return { visiblePois, metroMarkers: withPois };
  }
  const conflictsBaseline = item => {
    const rect = iconRect(item);
    return baseline.some(m =>
      miniRectsOverlap(rect, m.rect)
      || (Array.isArray(m.anchor) && Math.hypot(item.x - m.anchor[0], item.y - m.anchor[1]) < 12));
  };
  const filtered = visiblePois.filter(item => item.poi.id === trackedId || !conflictsBaseline(item));
  const filteredOrdinary = filtered.filter(item => item.poi.id !== trackedId);
  const relaid = layoutMetroMarkers(exits, {
    project,
    width: size,
    height: size,
    protectedRects: [...protectedRects, ...filteredOrdinary.map(iconRect)],
    protectedSegments,
  });
  if (countExits(relaid) >= baseCount) {
    return { visiblePois: filtered, metroMarkers: relaid };
  }
  return {
    visiblePois: visiblePois.filter(item => item.poi.id === trackedId),
    metroMarkers: baseline,
  };
}

export function filterMinimapPois(pois, { project, size, trackedId = null, maxCount = 6, minSpacingPx = 28, avoidRects = [], avoidSegments = [], goalPoint = null } = {}) {
  if (!Array.isArray(pois) || typeof project !== 'function' || !Number.isFinite(size)) return [];
  const margin = 8;
  const kept = [];
  const tryKeep = poi => {
    if (!poi?.world || !Number.isFinite(poi.world.x) || !Number.isFinite(poi.world.z)) return;
    const [x, y] = project(poi.world.x, poi.world.z);
    if (x < margin || y < margin || x > size - margin || y > size - margin) return;
    if (Array.isArray(goalPoint) && Math.hypot(x - goalPoint[0], y - goalPoint[1]) < 12) return;
    if (avoidRects.length) {
      const box = centeredMapRect(x, y, 12, 12);
      if (avoidRects.some(r => miniRectsOverlap(box, r))) return;
    }
    if (avoidSegments.length && avoidSegments.some(s => pointToSegmentDist(x, y, s) < 8)) return;
    if (poi.id !== trackedId) {
      if (kept.length >= maxCount) return;
      if (kept.some(item => Math.hypot(item.x - x, item.y - y) < minSpacingPx)) return;
    }
    kept.push({ poi, x, y });
  };
  if (trackedId) {
    const tracked = pois.find(p => p?.id === trackedId);
    if (tracked) tryKeep(tracked);
  }
  for (const poi of pois) {
    if (poi?.id === trackedId) continue;
    tryKeep(poi);
    if (kept.length >= maxCount) break;
  }
  return kept;
}

function drawMinimapHeadingCone(c, x, y, yaw) {
  c.save();
  c.translate(x, y);
  c.rotate(yaw);
  c.beginPath();
  c.moveTo(0, 0);
  c.arc(0, 0, 26, -Math.PI / 2 - 0.42, -Math.PI / 2 + 0.42);
  c.closePath();
  c.fillStyle = 'rgba(255, 249, 230, 0.22)';
  c.fill();
  c.restore();
}

function drawMinimapNextTurn(c, x, y, headingRad) {
  c.save();
  c.translate(x, y);
  c.rotate(headingRad);
  c.beginPath();
  c.arc(0, 0, 5.5, 0, Math.PI * 2);
  c.fillStyle = '#fff5d6';
  c.fill();
  c.lineWidth = 1.6;
  c.strokeStyle = '#1f5a63';
  c.stroke();
  c.beginPath();
  c.moveTo(3, 0);
  c.lineTo(-2, -2.5);
  c.lineTo(-1, 0);
  c.lineTo(-2, 2.5);
  c.closePath();
  c.fillStyle = '#1f5a63';
  c.fill();
  c.restore();
}

export const STREET_DISCOVERY_TTL_MS = 180_000;
export const STREET_DISCOVERY_MIN_INTERVAL_MS = 500;

export function formatStreetAmount(amount) {
  if (!Number.isFinite(amount) || amount < 0) return '';
  return Number.isInteger(amount) ? String(amount) : String(Number(amount.toFixed(2)));
}

export function formatStreetStraightDistance(distanceM, locale = getLocale()) {
  if (!Number.isFinite(distanceM) || distanceM < 0) return '';
  const isEn = String(locale).startsWith('en');
  if (distanceM < 1000) {
    const meters = Math.round(distanceM);
    return isEn ? `${meters} m straight` : `直线 ${meters} 米`;
  }
  const km = (distanceM / 1000).toFixed(1);
  return isEn ? `${km} km straight` : `直线 ${km} 公里`;
}

export function formatStreetCurrencyRate(locale = getLocale()) {
  return String(locale).startsWith('en') ? '1 Changsha Coin = 1 CNY' : '1 长沙币 = 1 元人民币';
}

export function formatStreetLifeModel(selection, { locale = getLocale(), compact = false } = {}) {
  const offer = selection?.offer ?? null;
  const place = selection?.place ?? null;
  if (!offer && !place) return null;
  const isEn = String(locale).startsWith('en');
  const currencyRate = formatStreetCurrencyRate(locale);

  let offerEntry = null;
  if (offer && typeof offer.name === 'string' && offer.name.trim()) {
    const reward = formatStreetAmount(offer.rewardYuan);
    if (reward !== '') {
      const name = t(offer.name);
      const distLabel = formatStreetStraightDistance(offer.distanceM, locale);
      const distPart = distLabel ? ` · ${distLabel}` : '';
      const text = isEn
        ? `Errand · ${name}${distPart} · Reward ${reward} coins`
        : `顺路跑腿 · ${name}${distPart} · 报酬 ${reward} 币`;
      const summaryText = isEn
        ? `Errand · ${name} · ${reward} coins`
        : `顺路跑腿 · ${name} · 报酬 ${reward} 币`;
      offerEntry = Object.freeze({
        kind: 'offer',
        id: offer.id,
        ready: Boolean(offer.ready),
        distanceM: Number.isFinite(offer.distanceM) ? offer.distanceM : null,
        rewardYuan: offer.rewardYuan,
        text,
        summaryText,
      });
    }
  }

  let placeEntry = null;
  if (place && typeof place.name === 'string' && place.name.trim()) {
    const hasItem = typeof place.item === 'string' && place.item.trim().length > 0;
    const price = hasItem ? formatStreetAmount(place.priceYuan) : '';
    const hasPrice = hasItem && price !== '';
    const name = t(place.name);
    const text = hasPrice
      ? (isEn
        ? `${name} · ${t(place.item)} ${price} coins`
        : `${name} · ${t(place.item)} ${price} 币`)
      : name;
    placeEntry = Object.freeze({
      kind: 'place',
      id: place.id,
      distanceM: Number.isFinite(place.distanceM) ? place.distanceM : null,
      item: hasPrice ? place.item : null,
      priceYuan: hasPrice ? place.priceYuan : null,
      text,
      summaryText: text,
    });
  }

  if (!offerEntry && !placeEntry) return null;
  const primary = offerEntry ?? placeEntry;
  return Object.freeze({
    offer: offerEntry,
    place: placeEntry,
    compact: Boolean(compact),
    summary: Object.freeze({ kind: primary.kind, id: primary.id, text: primary.summaryText }),
    currencyRate,
    ariaLabel: isEn ? 'Nearby street info' : '附近街区信息',
  });
}

function isStreetInputFocus(el) {
  if (!el || typeof el !== 'object') return false;
  if (el.isContentEditable === true) return true;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function isNodeVisible(el) {
  if (!el) return false;
  if (el.hidden === true || el.getAttribute?.('aria-hidden') === 'true') return false;
  return true;
}

// Read-only avoidance check. Higher-priority street context always wins over the optional strip.
export function shouldSuppressStreetDiscovery({
  doc = null,
  state = null,
  snapshot = null,
  delivery = null,
  route = null,
  inside = false,
  underground = false,
  navigationActive = false,
  photoMode = false,
  panelOpen = false,
  inputFocused = false,
  interactionHintVisible = false,
  hasActiveOrder = false,
} = {}) {
  const playMode = doc?.body?.dataset?.playMode ?? null;
  if (photoMode || snapshot?.photoMode === true || state?.photoMode === true
    || playMode === 'photo' || doc?.body?.classList?.contains?.('photo-mode')) {
    return Object.freeze({ suppressed: true, reason: 'photo-mode' });
  }

  const activeStatus = status => Boolean(status && !['idle', 'completed', 'cancelled', 'failed', 'done'].includes(status));
  if (hasActiveOrder || snapshot?.hasActiveOrder === true || delivery?.hasActiveOrder === true
    || activeStatus(delivery?.run?.status) || activeStatus(snapshot?.activeOrderStatus)
    || activeStatus(state?.order?.phase) || state?.streetOrderActive === true) {
    return Object.freeze({ suppressed: true, reason: 'active-order' });
  }

  const npcHint = doc?.getElementById?.('npc-hint');
  const streetBar = doc?.getElementById?.('street-life-bar');
  if (interactionHintVisible || snapshot?.interactionHintVisible === true
    || (npcHint && isNodeVisible(npcHint)) || (streetBar && isNodeVisible(streetBar))) {
    return Object.freeze({ suppressed: true, reason: 'interaction-hint' });
  }

  const targetBearing = doc?.getElementById?.('target-bearing');
  if (navigationActive || snapshot?.navigationActive === true
    || route?.reachable === true || (Array.isArray(route?.points) && route.points.length >= 2)
    || (targetBearing && isNodeVisible(targetBearing) && String(targetBearing.textContent ?? '').trim().length > 0)) {
    return Object.freeze({ suppressed: true, reason: 'navigation' });
  }

  if (inside || snapshot?.inside === true || state?.venue?.inside === true) {
    return Object.freeze({ suppressed: true, reason: 'inside' });
  }
  if (underground || snapshot?.underground === true || state?.underground === true) {
    return Object.freeze({ suppressed: true, reason: 'underground' });
  }

  const panelDataset = doc?.body?.dataset?.panel;
  const phoneShell = doc?.getElementById?.('smartphone-shell');
  const phoneFlag = doc?.documentElement?.dataset?.phoneOpen === 'true';
  const openDialog = typeof doc?.querySelector === 'function'
    ? doc.querySelector('dialog[open], .panel:not([hidden]), .dialog:not([hidden]), [role="dialog"]:not([hidden])')
    : null;
  if (panelOpen || snapshot?.panelOpen === true || (playMode && playMode !== 'explore')
    || Boolean(panelDataset) || phoneShell?.open === true || phoneFlag || Boolean(openDialog)) {
    return Object.freeze({ suppressed: true, reason: 'panel-open' });
  }

  if (inputFocused || snapshot?.inputFocused === true || isStreetInputFocus(doc?.activeElement)) {
    return Object.freeze({ suppressed: true, reason: 'input-focus' });
  }

  return Object.freeze({ suppressed: false, reason: '' });
}

function hasJourneyHistory(snap) {
  if (!snap || typeof snap !== 'object') return false;
  if ((Number(snap.distance) || 0) > 1 || (Number(snap.distanceRidden) || 0) > 1) return true;
  if (Array.isArray(snap.visited) && snap.visited.length > 0) return true;
  for (const key of ['photos', 'discoveries', 'encounters']) {
    const bag = snap[key];
    if (bag && typeof bag === 'object' && Object.keys(bag).length > 0) return true;
  }
  return false;
}

function readInitialStoredSave(storage) {
  if (!storage || typeof storage.getItem !== 'function') return false;
  try {
    const raw = storage.getItem(PROGRESS_KEY);
    return typeof raw === 'string' && raw.trim().length > 2;
  } catch {
    return false;
  }
}

function replaceChildrenSafe(el, nodes) {
  if (!el) return;
  if (typeof el.replaceChildren === 'function') {
    el.replaceChildren(...nodes);
    return;
  }
  if ('textContent' in el) el.textContent = '';
  for (const node of nodes) el.appendChild?.(node);
}

export function createStreetDiscoveryHud({
  doc = globalThis.document,
  getStreetSnapshot = null,
  openStreetDetail = null,
  getJourney = null,
  getDeliveryState = null,
  getRoute = null,
  isNewCharacter = null,
  storage = undefined,
  now = () => (globalThis.performance?.now?.() ?? Date.now()),
  ttlMs = STREET_DISCOVERY_TTL_MS,
  minIntervalMs = STREET_DISCOVERY_MIN_INTERVAL_MS,
  getViewport = null,
} = {}) {
  const controller = new AbortController();
  let barNode = null;
  let itemsEl = null;
  let closeBtn = null;
  let detailEl = null;
  let barMounted = false;
  let rateNode = null;
  let rateMounted = false;

  const initialHasStoredSave = storage !== undefined
    ? readInitialStoredSave(storage)
    : readInitialStoredSave((() => {
      try { return globalThis.localStorage ?? null; } catch { return null; }
    })());

  let eligible = null;
  let firstMovableAt = null;
  let dismissed = false;
  let expired = false;
  let expanded = false;
  let disposed = false;
  let lastPollAt = null;
  let lastSelection = null;
  let lastModel = null;
  let lastRenderSig = '';
  let lastRateText = '';
  let lastReason = '';
  let snapshotReads = 0;
  let lastState = null;

  const phoneToggle = doc?.getElementById?.('phone-toggle');
  let unread = false;
  function setUnread(value) {
    if (unread === value) return;
    unread = value;
    if (value) phoneToggle?.classList?.add?.('has-unread');
    else phoneToggle?.classList?.remove?.('has-unread');
  }
  phoneToggle?.addEventListener?.('click', () => {
    if (unread) dismiss();
  }, { signal: controller.signal });

  function nowMs(context) {
    if (Number.isFinite(context?.nowMs)) return context.nowMs;
    const value = Number(now());
    return Number.isFinite(value) ? value : 0;
  }

  function resolveCompact() {
    const viewport = typeof getViewport === 'function'
      ? (getViewport() ?? {})
      : {
        width: globalThis.window?.innerWidth,
        height: globalThis.window?.innerHeight,
        coarsePointer: Boolean(globalThis.matchMedia?.('(pointer: coarse)')?.matches),
      };
    return resolveHudViewportLayout(viewport).compact;
  }

  function syncCurrencyRate(active, locale) {
    if (!active) return;
    const balanceEl = doc?.getElementById?.('hud-balance');
    if (!balanceEl || typeof balanceEl.appendChild !== 'function') return;
    let node = rateNode ?? doc.getElementById?.('hud-currency-rate');
    if (!node && typeof doc.createElement === 'function') {
      node = doc.createElement('span');
      node.id = 'hud-currency-rate';
      node.className = 'hud-currency-rate';
      if (node.dataset) node.dataset.currencyRate = '1:1';
      balanceEl.appendChild(node);
      rateNode = node;
      rateMounted = true;
    }
    const text = formatStreetCurrencyRate(locale);
    if (node && (node.textContent !== text || lastRateText !== text)) {
      node.textContent = text;
      lastRateText = text;
    }
  }

  function syncExpandedDom() {
    if (detailEl) detailEl.hidden = !expanded;
    const summaryBtn = barNode?.querySelector?.('[data-street-discovery-summary]');
    summaryBtn?.setAttribute?.('aria-expanded', expanded ? 'true' : 'false');
    if (!expanded && detailEl) {
      if (typeof detailEl.replaceChildren === 'function') detailEl.replaceChildren();
      else detailEl.textContent = '';
    }
  }

  function hideBar(keepUnread = false) {
    setUnread(keepUnread);
    lastModel = null;
    lastRenderSig = '';
    if (expanded) {
      expanded = false;
      syncExpandedDom();
    }
    if (barNode && barNode.hidden !== true) barNode.hidden = true;
  }

  function ensureBarNode(locale) {
    const existing = barNode ?? doc?.getElementById?.('street-discovery-bar');
    if (existing) {
      if (!barNode) existing.addEventListener?.('click', handleBarClick, { signal: controller.signal });
      barNode = existing;
      itemsEl = existing.querySelector?.('[data-street-discovery-items]') ?? itemsEl;
      closeBtn = existing.querySelector?.('[data-street-discovery-close]') ?? closeBtn;
      detailEl = existing.querySelector?.('[data-street-discovery-detail]') ?? detailEl;
      return existing;
    }
    if (typeof doc?.createElement !== 'function') return null;
    const bar = doc.createElement('aside');
    bar.id = 'street-discovery-bar';
    bar.className = 'ride-hud-card street-discovery-bar';
    bar.hidden = true;
    bar.setAttribute?.('role', 'region');
    bar.setAttribute?.('aria-label', localizedPack('附近街区信息', 'Nearby street info'));

    const items = doc.createElement('div');
    items.className = 'street-discovery-items';
    if (items.dataset) items.dataset.streetDiscoveryItems = '';

    const close = doc.createElement('button');
    close.type = 'button';
    close.className = 'street-discovery-close';
    if (close.dataset) close.dataset.streetDiscoveryClose = 'true';
    close.setAttribute?.('aria-label', localizedPack('关闭街区信息', 'Dismiss street info'));
    close.textContent = '×';

    const detail = doc.createElement('div');
    detail.className = 'street-discovery-detail';
    detail.id = 'street-discovery-detail';
    detail.hidden = true;
    if (detail.dataset) detail.dataset.streetDiscoveryDetail = '';

    bar.appendChild?.(items);
    bar.appendChild?.(close);
    bar.appendChild?.(detail);
    bar.addEventListener?.('click', handleBarClick, { signal: controller.signal });

    const mountHost = typeof doc.querySelector === 'function' ? doc.querySelector('.ride-hud') : null;
    if (mountHost?.appendChild) mountHost.appendChild(bar);
    else if (doc.body?.appendChild) doc.body.appendChild(bar);
    else return null;

    barNode = bar;
    itemsEl = items;
    closeBtn = close;
    detailEl = detail;
    barMounted = true;
    return bar;
  }

  function renderModel(model, locale, showBar = true) {
    if (!model) {
      hideBar();
      return null;
    }
    const bar = ensureBarNode(locale);
    if (!showBar) {
      hideBar(true);
      return model;
    }
    setUnread(false);
    if (!bar) return model;
    const compact = model.compact;
    const sig = `${locale}\x1f${compact ? '1' : '0'}\x1f${model.offer ? `${model.offer.id}:${model.offer.text}` : ''}\x1e${model.place ? `${model.place.id}:${model.place.text}` : ''}`;
    if (bar.hidden !== false || sig !== lastRenderSig || closeBtn?.getAttribute?.('aria-label') !== localizedPack('关闭街区信息', 'Dismiss street info')) {
      bar.setAttribute?.('aria-label', model.ariaLabel);
      if (bar.dataset) bar.dataset.layout = compact ? 'compact' : 'desktop';
      closeBtn?.setAttribute?.('aria-label', localizedPack('关闭街区信息', 'Dismiss street info'));

      const targetItems = itemsEl ?? bar.querySelector?.('[data-street-discovery-items]');
      if (targetItems && typeof doc.createElement === 'function') {
        const entries = compact
          ? [{ kind: model.summary.kind, id: model.summary.id, text: model.summary.text, summary: true }]
          : [model.offer, model.place].filter(Boolean).map(entry => ({ kind: entry.kind, id: entry.id, text: entry.text, summary: false }));
        const buttons = entries.map(entry => {
          const btn = doc.createElement('button');
          btn.type = 'button';
          btn.className = entry.summary ? 'street-discovery-item street-discovery-summary' : 'street-discovery-item';
          if (btn.dataset) {
            btn.dataset.streetDiscoveryKind = entry.kind;
            btn.dataset.streetDiscoveryId = entry.id;
            if (entry.summary) btn.dataset.streetDiscoverySummary = 'true';
          }
          if (entry.summary) {
            btn.setAttribute?.('aria-controls', 'street-discovery-detail');
            btn.setAttribute?.('aria-expanded', expanded ? 'true' : 'false');
          }
          btn.textContent = entry.text;
          return btn;
        });
        replaceChildrenSafe(targetItems, buttons);
      }
      lastRenderSig = sig;
    }
    lastModel = model;
    syncDetailLines(model);
    if (bar.hidden !== false) bar.hidden = false;
    return model;
  }

  function syncDetailLines(model) {
    if (!expanded || !detailEl || !model || typeof doc.createElement !== 'function') return;
    const lines = [model.offer?.text, model.place?.text].filter(Boolean);
    const nodes = lines.map(line => {
      const p = doc.createElement('p');
      p.className = 'street-discovery-detail-line';
      p.textContent = line;
      return p;
    });
    const rate = doc.createElement('p');
    rate.className = 'street-discovery-detail-rate';
    rate.textContent = model.currencyRate;
    nodes.push(rate);
    const openTarget = model.summary ?? model.offer ?? model.place ?? null;
    if (openTarget?.kind && openTarget?.id) {
      const openBtn = doc.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'street-discovery-detail-open';
      if (openBtn.dataset) {
        openBtn.dataset.streetDiscoveryOpen = 'true';
        openBtn.dataset.streetDiscoveryKind = openTarget.kind;
        openBtn.dataset.streetDiscoveryId = openTarget.id;
      }
      openBtn.textContent = localizedPack('查看详情', 'View details');
      nodes.push(openBtn);
    }
    replaceChildrenSafe(detailEl, nodes);
    detailEl.hidden = false;
  }

  function resolveBaseEligibility(state) {
    if (typeof isNewCharacter === 'function') {
      const result = isNewCharacter(state);
      if (typeof result === 'boolean') return result;
    } else if (typeof isNewCharacter === 'boolean') {
      return isNewCharacter;
    }
    if (state?.isReturningSave === true) return false;
    if (initialHasStoredSave) return false;
    const journeyRef = getJourney?.();
    const journeySnap = typeof journeyRef?.readonlySnapshot === 'function'
      ? journeyRef.readonlySnapshot()
      : (journeyRef?.snapshot?.() ?? null);
    if (journeySnap && hasJourneyHistory(journeySnap)) return false;
    return true;
  }

  function buildContextFlags(state, context, snapshot = null) {
    let delivery = context.delivery ?? null;
    if (!delivery && typeof getDeliveryState === 'function') {
      try { delivery = getDeliveryState(); } catch { delivery = null; }
    }
    let route = context.route ?? null;
    if (!route && typeof getRoute === 'function') {
      try { route = getRoute(); } catch { route = null; }
    }
    return {
      doc,
      state,
      snapshot,
      delivery,
      route,
      inside: Boolean(context.inside ?? state?.venue?.inside ?? false),
      underground: Boolean(context.underground ?? state?.underground ?? false),
      navigationActive: Boolean(context.navigationActive ?? false),
      photoMode: Boolean(context.photoMode ?? false),
      panelOpen: Boolean(context.panelOpen ?? false),
      inputFocused: Boolean(context.inputFocused ?? false),
      interactionHintVisible: Boolean(context.interactionHintVisible ?? false),
      hasActiveOrder: Boolean(context.hasActiveOrder ?? false),
    };
  }

  function openVerifiedDetail(kind, id) {
    if (!kind || !id || dismissed || expired) return false;
    let latest = null;
    if (typeof getStreetSnapshot === 'function') {
      try { latest = getStreetSnapshot(lastState) ?? null; } catch { latest = null; }
      lastPollAt = now();
      snapshotReads += 1;
    }
    if (latest?.isNewCharacter === false || latest?.isReturningSave === true) {
      eligible = false;
      hideBar();
      return false;
    }
    const currentMs = Number(now());
    if (firstMovableAt !== null && Number.isFinite(currentMs) && currentMs - firstMovableAt >= ttlMs) {
      expired = true;
      hideBar();
      return false;
    }

    let verified = null;
    if (kind === 'offer' && Array.isArray(latest?.offers)) {
      const row = latest.offers.find(entry => entry?.id === id) ?? null;
      verified = row ? selectStreetLife({ offers: [row] }).offer : null;
    } else if (kind === 'place' && Array.isArray(latest?.places)) {
      const row = latest.places.find(entry => entry?.id === id) ?? null;
      verified = row ? selectStreetLife({ places: [row] }).place : null;
    }

    if (verified) {
      const freshSelection = latest ? selectStreetLife(latest) : lastSelection;
      lastSelection = freshSelection;
      if (openStreetDetail) {
        try { openStreetDetail(kind, verified.id); } catch { /* optional bridge never breaks HUD */ }
      }
      renderModel(formatStreetLifeModel(freshSelection, { locale: getLocale(), compact: resolveCompact() }), getLocale());
      return true;
    }

    // Item expired or vanished: refresh from the latest snapshot instead of opening stale detail.
    if (latest) {
      lastSelection = selectStreetLife(latest);
      renderModel(formatStreetLifeModel(lastSelection, { locale: getLocale(), compact: resolveCompact() }), getLocale());
    }
    return false;
  }

  function handleBarClick(event) {
    const target = event?.target;
    if (target?.closest?.('[data-street-discovery-close]')) {
      event?.preventDefault?.();
      dismiss();
      return;
    }
    const openBtn = target?.closest?.('[data-street-discovery-open="true"]');
    if (openBtn) {
      event?.preventDefault?.();
      const kind = openBtn.dataset?.streetDiscoveryKind ?? lastModel?.summary?.kind;
      const id = openBtn.dataset?.streetDiscoveryId ?? lastModel?.summary?.id;
      if (kind && id) openVerifiedDetail(kind, id);
      return;
    }
    const item = target?.closest?.('[data-street-discovery-kind]');
    if (!item) return;
    event?.preventDefault?.();
    const kind = item.dataset?.streetDiscoveryKind;
    const id = item.dataset?.streetDiscoveryId;
    if (!kind || !id) return;
    const isSummary = item.dataset?.streetDiscoverySummary === 'true';
    if (isSummary && lastModel?.compact) {
      expanded = !expanded;
      item.setAttribute?.('aria-expanded', expanded ? 'true' : 'false');
      if (expanded && lastModel) syncDetailLines(lastModel);
      else if (detailEl) detailEl.hidden = true;
      return;
    }
    openVerifiedDetail(kind, id);
  }

  function update(state = null, context = {}) {
    if (disposed) return null;
    lastState = state;
    const locale = getLocale();
    const currentMs = nowMs(context);
    const baseEligible = eligible !== false && resolveBaseEligibility(state);
    syncCurrencyRate(Boolean(baseEligible || eligible === true), locale);

    if (dismissed || expired || typeof getStreetSnapshot !== 'function') {
      hideBar();
      return null;
    }
    if (eligible === false || !baseEligible) {
      eligible = false;
      hideBar();
      return null;
    }

    const canMove = context.movable !== false && state?.canMove !== false && context.started !== false;
    if (!canMove) {
      hideBar();
      return null;
    }

    if (firstMovableAt === null) {
      const supplied = Number(context.firstMovableAt);
      firstMovableAt = Number.isFinite(supplied) && context.firstMovableAt !== undefined ? supplied : currentMs;
      eligible = true;
    }
    if (currentMs - firstMovableAt >= ttlMs) {
      expired = true;
      hideBar();
      return null;
    }

    const flags = buildContextFlags(state, context, null);
    const suppression = shouldSuppressStreetDiscovery(flags);
    if (suppression.suppressed) {
      lastReason = suppression.reason;
      hideBar();
      return null;
    }
    lastReason = '';

    const throttled = lastPollAt !== null && minIntervalMs > 0 && currentMs - lastPollAt < minIntervalMs;
    if (throttled) {
      return renderModel(formatStreetLifeModel(lastSelection, { locale, compact: resolveCompact() }), locale, context.showBar === true);
    }

    let snapshot = null;
    try {
      snapshot = getStreetSnapshot(state) ?? null;
    } catch {
      snapshot = null;
    }
    lastPollAt = currentMs;
    snapshotReads += 1;

    if (snapshot?.isNewCharacter === false || snapshot?.isReturningSave === true) {
      eligible = false;
      hideBar();
      return null;
    }

    const snapshotSuppression = shouldSuppressStreetDiscovery(buildContextFlags(state, context, snapshot));
    lastSelection = selectStreetLife(snapshot);
    if (snapshotSuppression.suppressed) {
      lastReason = snapshotSuppression.reason;
      hideBar();
      return null;
    }

    return renderModel(formatStreetLifeModel(lastSelection, { locale, compact: resolveCompact() }), locale, context.showBar === true);
  }

  function dismiss() {
    dismissed = true;
    hideBar();
  }

  return {
    update,
    dismiss,
    resetLocale() {
      lastRenderSig = '';
      lastRateText = '';
      if (barNode) closeBtn = barNode.querySelector?.('[data-street-discovery-close]') ?? closeBtn;
      if (barNode?.hidden === false && lastModel) renderModel({ ...lastModel }, getLocale());
    },
    getState() {
      return Object.freeze({
        eligible,
        firstMovableAt,
        dismissed,
        expired,
        expanded,
        visible: Boolean(barNode && barNode.hidden === false),
        snapshotReads,
        lastReason,
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      setUnread(false);
      controller.abort();
      if (barMounted && barNode) barNode.remove?.();
      else if (barNode) barNode.hidden = true;
      if (rateMounted && rateNode) rateNode.remove?.();
      barNode = null;
      itemsEl = null;
      closeBtn = null;
      detailEl = null;
      rateNode = null;
      lastModel = null;
      lastSelection = null;
      lastRenderSig = '';
    },
  };
}

export function createGameHud({world,pois,getJourney,experience,onTrack,onPhoto,onPostcard=()=>{},narratives=null,narrativesEn=null,audioGuides=null,audioGuidesV2=null,audioGuidesEn=null,pack6Art:initialPack6Art=null,onGuide=()=>{},onVoiceClip=()=>{},getGuideState=()=>({status:'idle'}),getRoute=()=>null,getTrail=()=>null,getTravelState,getDeliveryState,onDeliveryAction,getRideChallenge,onRideChallengeAction,getNavigationFocus=null,audio=null,audioStorage=undefined,getStreetSnapshot=null,openStreetDetail=null,getStreetMiniPlaces=null,isNewCharacter=null,streetDiscoveryOptions=null}) {
  let taskListSig=null,taskSummarySig=null,stampsSig=null,encountersSig=null,subjectsSig=null,postcardsSig=null,placesSig=null;
  let statsSignature='',poiVisuals=null,pack6Art=initialPack6Art,lastTime='day';
  let cachedJourneyRef=null,cachedJourneyContentRev=-1;
  let cachedDiscoveriesSig='',cachedPhotoStampsSig='',cachedEncountersKeysSig='',cachedSubjectsKeysSig='',cachedPhotosKeysSig='';
  let cachedPhotoCount=0,cachedDiscoveryCount=0,cachedEncounterCount=0;
  let poiVisualsVersion=0,pack6ArtVersion=0,guideContentVersion=0;
  let outdoorMinimapDisplay=null;
  let buildingPlateSignature=null,buildingPlateMounted=false,buildingPlateNode=null;
  let buildingPlateBuildingId=null,buildingPlateFadeTimer=null;
  const selectedChapters=new Map();
  const listeners=new AbortController();
  const stopClearance=observeActionClearance(document);
  const rideHud=createRideHud({
    getDeliveryState,
    onDeliveryAction,
    getRideChallenge,
    onRideChallengeAction,
    getPlayerLocation: state => world?.getWuyiLocationAt?.(state) ?? world?.debug?.getWuyiLocationAt?.(state) ?? null,
    getTravelState: typeof getTravelState === 'function'
      ? getTravelState
      : () => world?.getTravelState?.() ?? null,
    onPickupMarkerChange: target => {
      if (!world) return;
      if (target) world.setDeliveryPickupMarker?.(target);
      else if (typeof world.setDeliveryTargetMarker === 'function') world.setDeliveryPickupMarker?.(null);
    },
    onDeliveryMarkerChange: target => {
      if (!world) return;
      if (typeof world.setDeliveryTargetMarker === 'function') world.setDeliveryTargetMarker(target);
      else world.setDeliveryPickupMarker?.(target);
    },
  });
  const audioControls=audio?bindAudioControls({doc:globalThis.document,audio,storage:audioStorage}):null;
  const streetDiscovery=createStreetDiscoveryHud({
    doc:globalThis.document,
    getStreetSnapshot,
    openStreetDetail,
    getJourney,
    getDeliveryState,
    getRoute,
    isNewCharacter,
    ...(streetDiscoveryOptions&&typeof streetDiscoveryOptions==='object'?streetDiscoveryOptions:{}),
  });
  let lastHudState;
  const phone=bindPhone(listeners,()=>rideHud.update(lastHudState));
  let miniBase, miniBaseKey='', miniFrameKey='', miniSegmentsKey=[], miniRoute=[], miniTrail=[];
  let cachedStreetRaw=null, cachedMergedMini=null, streetMiniVersion=0;
  function getSurfaceMiniPois(){
    const raw=typeof getStreetMiniPlaces==='function'?getStreetMiniPlaces():null;
    if(raw!==cachedStreetRaw||!cachedMergedMini){
      cachedStreetRaw=raw;
      streetMiniVersion+=1;
      cachedMergedMini=mergeMiniPois(pois,normalizeStreetMiniPlaces(raw));
    }
    return cachedMergedMini;
  }
  const listen=(id,fn)=>{const el=$(id);if(el)el.addEventListener('click',fn,{signal:listeners.signal});};
  function resolveHudGuide(poiId,timeMode=lastTime,guideState=getGuideState(),{preferPlaying=true}={}){
    const chapters=resolvePoiGuideChapters(audioGuidesV2,audioGuides,poiId,audioGuidesEn);
    if(!chapters.length)return {chapters:[],active:null};
    if(preferPlaying&&['loading','playing'].includes(guideState?.status)){
      const playing=chapters.find(c=>c.entry.id===guideState.id);
      if(playing)return {chapters,active:playing};
    }
    const chosen=selectedChapters.get(poiId);
    const active=(chosen&&chapters.find(c=>c.chapter===chosen))||preferredGuide(chapters)||pickDefaultGuideChapter(chapters,timeMode);
    return {chapters,active};
  }
  listen('task-list',e=>{
    const button=e.target.closest('[data-track]');if(button)onTrack(button.dataset.track||null);
  });
  listen('encounter-list',e=>{
    const button=e.target.closest('[data-voice-path]');
    if(button?.dataset.voicePath)void onVoiceClip(button.dataset.voicePath);
  });
  listen('guide-subjects',e=>{const button=e.target.closest('[data-photo-id]');if(button)onPhoto(button.dataset.photoId);});
  listen('guide-postcards',e=>{
    const button=e.target.closest('[data-postcard-id]');
    if(!button)return;
    const postcard=resolvePoiPostcard(poiVisuals,button.dataset.postcardId);
    if(postcard)onPostcard(postcard,button);
  });
  listen('guide-places',e=>{
    const postcardButton=e.target.closest('[data-postcard-id]');
    if(postcardButton){
      const postcard=resolvePoiPostcard(poiVisuals,postcardButton.dataset.postcardId);
      if(postcard)onPostcard(postcard,postcardButton);
      return;
    }
    const tab=e.target.closest('[data-guide-chapter]');
    if(tab){
      const poiId=tab.dataset.guidePoi,chapter=tab.dataset.guideChapter;
      if(!poiId||!chapter)return;
      selectedChapters.set(poiId,chapter);
      const {active}=resolveHudGuide(poiId,lastTime,getGuideState(),{preferPlaying:false});
      if(active?.entry){
        const cur=getGuideState();
        if(!(cur?.id===active.entry.id&&['loading','playing'].includes(cur?.status)))void onGuide(active.entry);
      }
      placesSig=null;if(world&&getJourney())update(world.getState());
      return;
    }
    const button=e.target.closest('[data-guide-poi],[data-guide-id]');
    if(!button)return;
    const poiId=button.dataset.guidePoi||button.dataset.guideId;
    const {active}=resolveHudGuide(poiId,lastTime);
    if(active?.entry)void onGuide(active.entry);
  });
  function goalTitle(goal){
    return goal.type==='visit'&&getLocale()==='en'?message`走近${goal.short}`:t(goal.title);
  }
  function row(g,selected=false){
    const detail=getLocale()==='en'&&g.type==='visit'
      ? narrativesEn?.byId?.[g.poiId]?.detail||t('沿可通行的道路走近并停留，留下到访记录；入口以现场通行条件为准。')
      : t(g.detail);
    return `<li class="${g.done?'done':''}${selected?' selected':''}"><span class="goal-check">${g.done?'✓':g.type==='photo'?'▣':'◇'}</span><div><strong>${escape(goalTitle(g))}</strong><small>${g.done?t('已留下记录'):escape(detail)}</small><span class="lookout-bearing">${escape(t(g.label||''))} · ${formatDistance(g.distance||0)}${g.type==='photo'?t(' · 摄影'):t(' · 到访')}</span></div><button class="track-lookout" data-track="${selected?'':escape(g.id)}" aria-label="${selected?t('取消关注'):(t('关注')+escape(goalTitle(g)))}">${selected?t('取消'):t('关注')}</button></li>`;}
  function ensureBuildingPlateNode(){
    const existing=$('building-plate');
    if(existing)return existing;
    if(buildingPlateNode)return buildingPlateNode;
    const created=createBuildingPlateElement(globalThis.document);
    if(created){
      buildingPlateNode=created;
      buildingPlateMounted=true;
    }
    return created;
  }
  function clearBuildingPlateFadeTimer(){
    if(buildingPlateFadeTimer!==null){
      clearTimeout(buildingPlateFadeTimer);
      buildingPlateFadeTimer=null;
    }
  }
  // The presenter only tracks building and locale. Street hints can change in place.
  let plateBuilding=null,plateStreetLine='';
  function currentPlateStreetLine(){
    const bar=$('street-life-bar');
    return bar&&!bar.hidden?($('street-life-line')?.textContent??''):'';
  }
  function updateBuildingPlate(buildingInfo){
    const locale=getLocale();
    const model=formatBuildingPlate(buildingInfo,locale);
    const nextBuildingId=model
      ?(buildingInfo?.buildingId??buildingInfo?.id??`${model.buildingKind}\x1f${model.title}`)
      :null;
    plateBuilding=model?buildingInfo:null;
    plateStreetLine=model?currentPlateStreetLine():'';
    const name=plateStreetLine&&plateBuildingName(buildingInfo,locale==='en');
    const suppressedByStreetBar=Boolean(name&&plateStreetLine.includes(name));
    const nextSig=model
      ? `${locale}\x1f${suppressedByStreetBar}\x1f${nextBuildingId}\x1f${model.buildingKind}\x1f${model.usage}\x1f${model.title}\x1f${model.shopsLine}\x1f${model.interiorLine}`
      : '';
    if(nextSig===buildingPlateSignature)return model;
    buildingPlateSignature=nextSig;
    if(!model||suppressedByStreetBar){
      clearBuildingPlateFadeTimer();
      buildingPlateBuildingId=null;
      const plate=buildingPlateNode??$('building-plate');
      if(plate){
        if(plate.hidden!==true)plate.hidden=true;
        if(plate.style&&plate.style.opacity!=='0')plate.style.opacity='0';
        if(plate.dataset&&plate.dataset.buildingPlateState!=='hidden')plate.dataset.buildingPlateState='hidden';
      }
      return model;
    }
    const plate=ensureBuildingPlateNode();
    if(!plate)return model;
    const buildingChanged=nextBuildingId!==buildingPlateBuildingId;
    buildingPlateBuildingId=nextBuildingId;
    if(plate.hidden!==false)plate.hidden=false;
    if(plate.dataset){
      if(buildingChanged&&plate.dataset.buildingPlateState!=='visible')plate.dataset.buildingPlateState='visible';
      if(plate.dataset.buildingKind!==model.buildingKind)plate.dataset.buildingKind=model.buildingKind;
    }
    if(buildingChanged){
      clearBuildingPlateFadeTimer();
      if(plate.style)plate.style.opacity='1';
      buildingPlateFadeTimer=setTimeout(()=>{
        buildingPlateFadeTimer=null;
        if(plate.style)plate.style.opacity='0';
        if(plate.dataset)plate.dataset.buildingPlateState='faded';
      },3500);
      buildingPlateFadeTimer?.unref?.();
    }
    const usageEl=plate.querySelector?.('[data-building-plate-usage]');
    const titleEl=plate.querySelector?.('[data-building-plate-title]');
    const shopsEl=plate.querySelector?.('[data-building-plate-shops]');
    const interiorEl=plate.querySelector?.('[data-building-plate-interior]');
    if(titleEl){
      if(usageEl){
        const hideUsage=!model.usage;
        if(usageEl.hidden!==hideUsage)usageEl.hidden=hideUsage;
        write(usageEl,model.usage);
      }
      write(titleEl,model.title);
      if(shopsEl){
        const hideShops=!model.shopsLine;
        if(shopsEl.hidden!==hideShops)shopsEl.hidden=hideShops;
        write(shopsEl,model.shopsLine);
      }
      if(interiorEl){
        const hideInterior=!model.interiorLine;
        if(interiorEl.hidden!==hideInterior)interiorEl.hidden=hideInterior;
        write(interiorEl,model.interiorLine);
      }
    }else{
      const fallbackText=[model.usage,model.title,model.shopsLine,model.interiorLine].filter(Boolean).join(' · ');
      write(plate,fallbackText);
    }
    return model;
  }
  function update(state){
    lastHudState=state;
    const minimap=$('minimap-button');
    const hour=state?.clock?.hour;
    const nightMode=String(Number.isFinite(hour)?hour<6||hour>=19:state?.time==='night');
    for(const node of [minimap,globalThis.document?.body]){
      if(node?.dataset&&node.dataset.nightMode!==nightMode)node.dataset.nightMode=nightMode;
    }
    if(state&&Object.hasOwn(state,'nearbyBuilding'))updateBuildingPlate(state.nearbyBuilding);
    else if(plateBuilding&&plateStreetLine!==currentPlateStreetLine())updateBuildingPlate(plateBuilding);
    const drinkLine=$('drink-status');
    if(drinkLine){
      const {status,statusRemainingMs}=world?.getStreetToyState?.()??{};
      let label='';
      if(Number.isFinite(statusRemainingMs)&&statusRemainingMs>0){
        const seconds=Math.ceil(statusRemainingMs/1000);
        if(status==='warm')label=message`鲜奶茶余韵 · 剩 ${seconds}s`;
        if(status==='cool')label=message`冰饮清爽 · 剩 ${seconds}s`;
      }
      if(drinkLine.hidden!==!label)drinkLine.hidden=!label;
      if(drinkLine.textContent!==label)drinkLine.textContent=label;
    }
    const deliveryTarget=rideHud.update(state);
    syncLifeToolbar(globalThis.document,{
      held:state?.held??null,
      mobility:state?.mobility??null,
      delivery:getDeliveryState?.()??null,
      viewport:{
        width:globalThis.window?.innerWidth,
        height:globalThis.window?.innerHeight,
        coarsePointer:Boolean(globalThis.matchMedia?.('(pointer: coarse)')?.matches),
      },
    });
    const journey=getJourney();
    if(!journey)return;
    journey.observeDistance(state.distanceWalked);
    const data=typeof journey.readonlySnapshot==='function'?journey.readonlySnapshot():journey.snapshot();
    const narrativeById=localizedPack(narratives,narrativesEn)?.byId??narratives;
    const nearest=pois.find(p=>p.id===state.nearestPoi?.id);
    write($('place-name'),formatDistrictAndBuildingLabel({
      place:state.place,
      arrivals:state.arrivals,
      nearest,
      nearestPoi:state.nearestPoi,
      nearbyBuilding:state.nearbyBuilding,
      districtName:state.districtName??nearest?.district??'',
    }));
    write($('district-name'),!state.place&&nearest?.district?message`长沙 · ${t(playerDistrict(nearest.district))}`:t('长沙市'));
    const worldTimeEl=$('world-time');
    const gameTimeLabel = localizedPack('游戏时间', 'Game time');
    const mapTime = Number.isFinite(state.clock?.hour)
      ? `${gameTimeLabel} ${formatClockHour(state.clock.hour)} · ${weatherName(state.weather ?? state.clock.weather)}`
      : `${gameTimeLabel} ${formatWorldTimeText(state)}`;
    // The app owns the split time/weather spans after the clock mounts.
    if(worldTimeEl?.dataset?.clockSlots!=='split')write(worldTimeEl,mapTime);
    if(worldTimeEl?.dataset){
      const weather=state.weather||state.clock?.weather||'clear';
      if(worldTimeEl.dataset.weather!==weather)worldTimeEl.dataset.weather=weather;
      if(worldTimeEl.dataset.timeKind!=='game-time')worldTimeEl.dataset.timeKind='game-time';
    }
    if(typeof worldTimeEl?.setAttribute==='function'){
      const title=localizedPack('城内模拟时间（与零钱账本的现实北京时间独立）', 'In-game simulated time (separate from Beijing real time in the wallet ledger)');
      if(worldTimeEl.getAttribute?.('title')!==title)worldTimeEl.setAttribute('title',title);
    }
    write($('compass-direction'),[t('北'),t('东北'),t('东'),t('东南'),t('南'),t('西南'),t('西'),t('西北')][((Math.round(state.yaw/(Math.PI/4))%8)+8)%8]);
    const nearby=experience.nearby(state,data),tracked=experience.tracked(data,state);
    const trackedRow=tracked&&tracked.type!=='photo'?{...tracked,...bearingTo(state,tracked.world)}:null;
    const timeMode=state.time||'day';
    if(timeMode!==lastTime){lastTime=timeMode;selectedChapters.clear();}
    const guideState=getGuideState();
    const locale=getLocale();
    const hasContentRev=typeof journey.contentRevision==='number';
    let discoveriesSig,photoStampsSig,encountersKeysSig,subjectsKeysSig,photosKeysSig;
    let photoCount,discoveryCount,encounterCount;
    if(hasContentRev&&journey===cachedJourneyRef&&journey.contentRevision===cachedJourneyContentRev){
      discoveriesSig=cachedDiscoveriesSig;
      photoStampsSig=cachedPhotoStampsSig;
      encountersKeysSig=cachedEncountersKeysSig;
      subjectsKeysSig=cachedSubjectsKeysSig;
      photosKeysSig=cachedPhotosKeysSig;
      photoCount=cachedPhotoCount;
      discoveryCount=cachedDiscoveryCount;
      encounterCount=cachedEncounterCount;
    }else{
      discoveriesSig=keysSig(data.discoveries);
      photoStampsSig=data.photoStamps?.join('\x1f')??'';
      encountersKeysSig=keysSig(data.encounters);
      subjectsKeysSig=keysSig(data.subjects);
      photosKeysSig=keysSig(data.photos);
      photoCount=Object.keys(data.photos).length;
      discoveryCount=Object.keys(data.discoveries).length;
      encounterCount=Object.keys(data.encounters).length;
      if(hasContentRev){
        cachedJourneyRef=journey;
        cachedJourneyContentRev=journey.contentRevision;
        cachedDiscoveriesSig=discoveriesSig;
        cachedPhotoStampsSig=photoStampsSig;
        cachedEncountersKeysSig=encountersKeysSig;
        cachedSubjectsKeysSig=subjectsKeysSig;
        cachedPhotosKeysSig=photosKeysSig;
        cachedPhotoCount=photoCount;
        cachedDiscoveryCount=discoveryCount;
        cachedEncounterCount=encounterCount;
      }
    }
    const poiVisualsSig=`${poiVisualsVersion}\x1f${poiVisuals?.stamps?.length??0}\x1f${poiVisuals?.silhouettes?.length??0}\x1f${poiVisuals?.postcards?.length??0}\x1f${keysSig(poiVisuals?.aliases)}`;
    const stats=html`<div><strong>${formatDistance(data.distance)}</strong><span>步行里程</span></div><div><strong>${formatDistance(data.distanceRidden??0)}</strong><span>骑行里程</span></div><div><strong>${message`${photoCount} 张`}</strong><span>留下的照片</span></div><div><strong>${message`${discoveryCount} 处`}</strong><span>到访地点</span></div><div><strong>${message`${encounterCount} 位`}</strong><span>街角相遇</span></div>`;
    if(stats!==statsSignature){statsSignature=stats;$('journey-stats').innerHTML=stats;}
    let nearbySig='';
    for(let i=0;i<nearby.length;i++){
      const g=nearby[i];
      const enDetail=locale==='en'&&g.type==='visit'?(narrativesEn?.byId?.[g.poiId]?.detail??''):'';
      nearbySig+=`${g.id}\x1f${g.done?1:0}\x1f${Math.round(g.distance||0)}\x1f${g.label??''}\x1f${g.type??''}\x1f${g.title??''}\x1f${g.short??''}\x1f${g.detail??''}\x1f${enDetail}\x1e`;
    }
    const nextTaskListSig=`${locale}\x1d${nearbySig}\x1d${trackedRow?.id??''}\x1d${guideContentVersion}\x1d${narrativesEn?1:0}`;
    if(nextTaskListSig!==taskListSig){
      taskListSig=nextTaskListSig;
      $('task-list').innerHTML=nearby.map(g=>row(g,g.id===trackedRow?.id)).join('')||html`<li>附近暂无可选地点，可在城市地图上选择目的地。</li>`;
    }
    const nextTaskSummarySig=`${locale}\x1d${trackedRow?`${trackedRow.id}\x1f${trackedRow.type??''}\x1f${trackedRow.short??''}\x1f${trackedRow.title??''}`:''}`;
    if(nextTaskSummarySig!==taskSummarySig){
      taskSummarySig=nextTaskSummarySig;
      $('task-summary').textContent=trackedRow?message`正在关注：${goalTitle(trackedRow)} · 随时可以更换`:t('可选择目的地，也可以沿街随意走走。');
    }
    const nextStampsSig=`${locale}\x1d${discoveriesSig}\x1d${photoStampsSig}\x1d${poiVisualsSig}\x1d${guideContentVersion}`;
    if(nextStampsSig!==stampsSig){
      stampsSig=nextStampsSig;
      const achieved=Object.values(data.discoveries).map(p=>{const n=narrativeById?.[p.id];return {stamp:n?.stamp||message`${p.name}足迹`,stampNote:n?.stampNote??''};});
      const stampWall=buildStampWallEntries(poiVisuals,Object.keys(data.discoveries)).filter(stamp=>!PHOTO_LOOKOUTS.some(goal=>goal.id===stamp.id));
      const travelStampsEl=$('travel-stamps');
      let stampsHtml='';
      if(stampWall.length){
        travelStampsEl.className='stamp-wall';
        stampsHtml=html`<p class="stamp-wall-heading">街区印章</p>`+stampWall.map((stamp,index)=>{
          const silhouette=!stamp.visited?resolvePoiSilhouette(poiVisuals,stamp.id):null;
          const imgSrc=silhouette?silhouette.path:stamp.path;
          const imgAttrs=silhouette?` class="is-silhouette" data-fallback-src="/${escape(stamp.path)}"`:'';
          return html`<article class="stamp-wall-entry ${stamp.visited?'visited':'unvisited'} tilt-${index%3}"><span class="stamp-paper"><img${imgAttrs} src="/${escape(imgSrc)}" alt="${escape(message`${stamp.name}印章`)}" loading="lazy" decoding="async" width="128" height="128"></span><strong>${stampNameMarkup(stamp.name)}</strong><small>${stamp.visited?t('已盖章'):t('待盖章')}</small></article>`;
        }).join('');
      }else{
        travelStampsEl.className='';
        stampsHtml=achieved.map(g=>`<span class="travel-stamp"${g.stampNote?` title="${escape(t(g.stampNote))}"`:''}>${escape(t(g.stamp))}${g.stampNote?`<small class="stamp-note">${escape(t(g.stampNote))}</small>`:''}</span>`).join('')||html`<p class="empty-note">手账会记录去过的地方和拍下的照片。</p>`;
      }
      stampsHtml+=html`<section class="photo-stamp-wall" aria-label="照片印章"><h4 class="stamp-wall-heading">照片印章</h4>${PHOTO_LOOKOUTS.map(goal=>{
        const stamped=data.photoStamps?.includes(goal.id),visual=resolvePoiStamp(poiVisuals,goal.id);
        const silhouette=!stamped&&visual?resolvePoiSilhouette(poiVisuals,goal.id):null;
        const imgSrc=silhouette?silhouette.path:visual?.path;
        const imgAttrs=silhouette?` class="is-silhouette" data-fallback-src="/${escape(visual.path)}"`:'';
        return `<article class="stamp-wall-entry ${stamped?'visited':'unvisited'}" data-photo-stamp-id="${escape(goal.id)}"><span class="stamp-paper">${visual?`<img${imgAttrs} src="/${escape(imgSrc)}" alt="" loading="lazy" decoding="async" width="128" height="128">`:`<span class="photo-stamp-seal">${stampNameMarkup(goal.stamp,{breakLines:true})}</span>`}</span><strong>${stampNameMarkup(goal.short)}</strong><small title="${escape(t(goal.detail))}">${stamped?t('已盖章'):t('待盖章')}</small></article>`;
      }).join('')}</section>`;
      travelStampsEl.innerHTML=stampsHtml;
      if(typeof travelStampsEl.querySelectorAll==='function'){
        for(const img of travelStampsEl.querySelectorAll('img.is-silhouette[data-fallback-src]')){
          img.addEventListener('error',()=>{
            const fallback=img.dataset.fallbackSrc;
            img.classList.remove('is-silhouette');
            delete img.dataset.fallbackSrc;
            if(fallback)img.src=fallback;
          },{once:true});
        }
      }
    }
    const nextEncountersSig=`${locale}\x1d${encountersKeysSig}\x1d${pack6ArtVersion}\x1d${pack6Art?1:0}`;
    if(nextEncountersSig!==encountersSig){
      encountersSig=nextEncountersSig;
      $('encounter-list').innerHTML=Object.values(data.encounters).map(e=>{
        const portrait=e.portraitPath?{path:e.portraitPath,name:e.name}:resolveNpcPortrait(pack6Art,e.roleKey||e.role||e.name,e.npcSeed??e.id);
        return `<article class="field-card encounter-card">${portrait?html`<div class="npc-portrait-frame"><img src="/${escape(portrait.path)}" alt="${escape(message`${portrait.name||e.name}立绘`)}" width="58" height="58" loading="lazy" decoding="async"></div>`:''}<div class="encounter-body"><small>${escape(t(e.place))}</small><h3>${escape(t(e.name))}</h3><p>${escape(e.message)}</p>${e.greetingAudioPath?html`<button type="button" class="secondary encounter-voice-button" data-voice-path="${escape(e.greetingAudioPath)}">重听市民语音</button>`:''}</div></article>`;
      }).join('')||html`<p class="empty-note">路上遇见人时，可以聊聊、问方向，或邀请合影。</p>`;
    }
    const nextSubjectsSig=`${locale}\x1d${subjectsKeysSig}\x1d${photosKeysSig}\x1d${discoveriesSig}`;
    if(nextSubjectsSig!==subjectsSig){
      subjectsSig=nextSubjectsSig;
      const subjects=guideSubjects(data),discoveryCount=Object.keys(data.discoveries??{}).length;
      $('guide-summary').textContent=message`${subjects.length} 个入镜建筑 · ${discoveryCount} 处足迹`;
      $('guide-subjects').innerHTML=subjects.map(s=>html`<article class="field-card"><small>镜头里的长沙</small><h3>${escape(t(subjectName(s)))}</h3><button class="secondary" data-photo-id="${escape(s.firstPhotoId)}">回看这张照片</button></article>`).join('')||html`<p class="empty-note">画面中清晰可见的建筑，会随保存的照片记在这里。人物与沿途风景也可以自由拍摄。</p>`;
    }
    const nextPostcardsSig=`${locale}\x1d${discoveriesSig}\x1d${photoStampsSig}\x1d${poiVisualsSig}`;
    if(nextPostcardsSig!==postcardsSig){
      postcardsSig=nextPostcardsSig;
      const postcardWall=$('guide-postcards');
      if(postcardWall){
        const allPostcards=Array.isArray(poiVisuals?.postcards)?poiVisuals.postcards:[];
        if(!allPostcards.length){
          postcardWall.innerHTML=html`<p class="empty-note">正在整理星城明信片…</p>`;
        }else{
          const discoveredIds=new Set(Object.keys(data.discoveries));
          for(const [aliasId,canonicalId] of Object.entries(poiVisuals?.aliases??{})){
            if(discoveredIds.has(aliasId))discoveredIds.add(canonicalId);
          }
          const pixelCards=[],watercolorCards=[];
          for(const card of allPostcards){
            if(classifyPostcardSeries(poiVisuals,card)==='pixel')pixelCards.push(card);
            else watercolorCards.push(card);
          }
          const renderSeries=(series,titleText,descText,cards)=>{
            if(!cards.length)return '';
            const badge=postcardSeriesLabel(series);
            const items=cards.map(card=>{
              const visitedCard=discoveredIds.has(card.id)||data.photoStamps?.includes(card.id);
              return `<button type="button" class="postcard-frame postcard-gallery-card${visitedCard?' is-visited':''}" data-postcard-id="${escape(card.id)}" data-postcard-series="${series}" aria-label="${escape(message`查看${card.name}明信片大图`)}"><span class="postcard-media"><img src="/${escape(card.path)}" alt="${escape(message`${card.name}艺术明信片`)}" loading="lazy" decoding="async" width="${Number(card.width)||640}" height="${Number(card.height)||426}"><span class="postcard-series-badge" data-postcard-series="${series}">${escape(badge)}</span></span><span class="postcard-meta"><strong>${escape(t(card.name))}</strong><small>${visitedCard?t('已到访'):t('未到访')}</small></span></button>`;
            }).join('');
            return `<section class="postcard-series-group" data-postcard-series="${series}"><header class="postcard-series-header"><h4>${escape(t(titleText))} <span class="postcard-series-count">${cards.length}</span></h4><p>${escape(t(descText))}</p></header><div class="postcard-gallery-grid">${items}</div></section>`;
          };
          postcardWall.innerHTML=renderSeries('pixel','像素手账邮票','以街区印章为原型的等轴像素插画',pixelCards)+renderSeries('watercolor','长沙风貌手绘','水彩笔触收录的城景与街巷风物',watercolorCards);
        }
      }
    }
    let chaptersSig='';
    for(const [k,v] of selectedChapters)chaptersSig+=`${k}\x1f${v}\x1e`;
    const nextPlacesSig=`${locale}\x1d${discoveriesSig}\x1d${timeMode}\x1d${guideState?.id??''}\x1d${guideState?.status??''}\x1d${chaptersSig}\x1d${poiVisualsSig}\x1d${guideContentVersion}`;
    if(nextPlacesSig!==placesSig){
      placesSig=nextPlacesSig;
      const discoveries=Object.values(data.discoveries);
      $('guide-places').innerHTML=discoveries.map(p=>{
        const n=narrativeById?.[p.id],photo=n?.photoGuide,timeLabel={day:t('晴日'),sunset:t('黄昏'),night:t('夜色')}[photo?.suggestedTime];
        const {chapters,active}=resolveHudGuide(p.id,timeMode,guideState),guide=active?.entry??null;
        const guideActive=guide&&guideState?.id===guide.id&&['loading','playing'].includes(guideState?.status);
        const guideExpanded=Boolean(guide&&((guideState?.id===guide.id&&guideState?.status==='unsupported')||selectedChapters.has(p.id)));
        const chapterTabs=chapters.length>1?html`<div class="guide-chapter-tabs" role="group" aria-label="导览章节">${chapters.map(c=>`<button type="button" class="guide-chapter-tab${c.chapter===active.chapter?' active':''}" data-guide-poi="${escape(p.id)}" data-guide-chapter="${escape(c.chapter)}" aria-pressed="${c.chapter===active.chapter?'true':'false'}">${escape(t(c.label))}</button>`).join('')}</div>`:'';
        const transcriptSummary=active?.entry?.language==='en'?t('查看英文导览词'):t('查看导览词');
        const transcriptLang=active?.entry?.language==='en'?' lang="en"':'';
        const postcard=resolvePoiPostcard(poiVisuals,p.id);
        const postcardSeries=postcard?classifyPostcardSeries(poiVisuals,postcard):null;
        const guideButtonLabel=guide?(chapters.length>1?message`${guideActive?'停止':'收听'}${active.label}语音导览（约 ${guideDurationSeconds(guide)} 秒）`:message`${guideActive?'停止':'收听'}语音导览（约 ${guideDurationSeconds(guide)} 秒）`):'';
        const postcardMarkup=postcard?`<button type="button" class="postcard-frame guide-place-postcard-button" data-postcard-id="${escape(postcard.id)}" data-postcard-series="${postcardSeries}" aria-label="${escape(message`查看${postcard.name}明信片大图`)}"><span class="postcard-media"><img class="guide-place-postcard" src="/${escape(postcard.path)}" alt="${escape(t(postcard.name))}${escape(t('明信片缩略图'))}" loading="lazy" decoding="async" width="${Number(postcard.width)||640}" height="${Number(postcard.height)||426}"><span class="postcard-series-badge" data-postcard-series="${postcardSeries}">${escape(postcardSeriesLabel(postcardSeries))}</span></span></button>`:'';
        return html`<article class="field-card guide-place-card">${postcardMarkup}<small>已到访</small><h3>${escape(t(p.name))}</h3>${n?.culturalIntro?`<p class="guide-narrative">${escape(n.culturalIntro)}</p>`:''}${photo?.framing?html`<p class="guide-narrative">拍摄建议 · ${escape(photo.framing)}${timeLabel?message` · 建议${timeLabel}`:''}</p>`:''}${guide?html`${chapterTabs}<button class="secondary guide-audio-button" data-guide-poi="${escape(p.id)}" data-guide-id="${escape(guide.id)}">${escape(guideButtonLabel)}</button><details class="guide-transcript"${guideExpanded?' open':''}><summary>${transcriptSummary}</summary><p${transcriptLang}>${escape(guide.transcript)}</p></details>`:''}${n?.stampNote?`<small class="stamp-note">${escape(n.stampNote)}</small>`:''}</article>`;
      }).join('')||html`<p class="empty-note">这里会显示你去过的地点。</p>`;
    }
    const navFocus = getNavigationFocus?.() ?? null;
    const inside=state.venue?.inside??world.getVenueSessionSnapshot?.()?.state==='inside';
    const navigation=resolveHudNavigation({state,inside,navFocus,route:getRoute(),deliveryTarget,tracked:trackedRow});
    const bearing=typeof navigation.bearing==='string'?navigation.bearing.trim():'';
    const targetBearingEl=$('target-bearing');
    if(targetBearingEl){
      if(targetBearingEl.hidden!==!bearing)targetBearingEl.hidden=!bearing;
      if(targetBearingEl.textContent!==bearing)targetBearingEl.textContent=bearing;
    }
    const undergroundMap=typeof world?.getWuyiUndergroundMap==='function'?world.getWuyiUndergroundMap():null;
    streetDiscovery.update(state,{
      inside:Boolean(inside),
      underground:isUndergroundMapActive(undergroundMap)||Boolean(state.underground),
      navigationActive:Boolean(navigation.bearing||getRoute()?.reachable),
      photoMode:Boolean(state.photoMode),
      movable:state.canMove!==false,
    });
    if(inside&&outdoorMinimapDisplay===null){
      outdoorMinimapDisplay=minimap.style.display;
      minimap.style.display='none';
    }else if(!inside&&outdoorMinimapDisplay!==null){
      minimap.style.display=outdoorMinimapDisplay;
      outdoorMinimapDisplay=null;
    }
    if (!inside&&!document.hidden&&!minimap.hidden) drawMinimap(state,data,navigation,discoveriesSig);
  }
  let buildingBounds=new WeakMap(),boundsRevision;
  function drawMinimap(state, data, {deliveryTarget,goal,arrived}, discoveriesSig = keysSig(data.discoveries)) {
    const canvas = $('mini-map'), size = canvas.clientWidth||196, dpr = Math.min(devicePixelRatio || 1, 2);
    const underground=typeof world.getWuyiUndergroundMap==='function'?world.getWuyiUndergroundMap():null;
    const undergroundActive=isUndergroundMapActive(underground);
    const {cx:viewCx,cz:viewCz,scale}=computeMinimapView(size,state,undergroundActive?underground:null);
    const scaleKey=Number(scale.toFixed(4));
    const scaleBar=computeMinimapScaleBar(size,scale,undergroundActive);
    const pixels=Math.round(size*dpr), padding=16, extent=size+2*padding;
    const grid=padding/scale, cx=Math.round(viewCx/grid)*grid, cz=Math.round(viewCz/grid)*grid;
    const revision=world.getLocalMapRevision();
    if(revision!==boundsRevision){buildingBounds=new WeakMap();boundsRevision=revision;}
    const baseKey=[size,dpr,scaleKey,cx,cz,revision].join('/');
    const route=getRoute(),trail=getTrail(),routePoints=route?.reachable?route.points:null;
    const xy=mapProjection(viewCx,viewCz,scale,size,size);
    const [rawPlayerX,rawPlayerY]=undergroundActive?xy(state.x,state.z):[size/2,size/2];
    const arrowMargin=12;
    const playerX=undergroundActive?Math.max(arrowMargin,Math.min(size-arrowMargin,rawPlayerX)):size/2;
    const playerY=undergroundActive?Math.max(arrowMargin,Math.min(size-arrowMargin,rawPlayerY)):size/2;
    let goalPoint=null;
    if(goal){const [gx,gy]=xy(goal.world.x,goal.world.z);const dx=gx-size/2,dy=gy-size/2;
      const ratio=Math.min(1,(size/2-12)/Math.max(Math.abs(dx),Math.abs(dy),1));
      goalPoint=[size/2+dx*ratio,size/2+dy*ratio];}
    const protectedRects=[
      centeredMapRect(playerX,playerY,24,24),
      undergroundActive
        ? {x:Math.max(0,scaleBar.x-2),y:Math.max(0,scaleBar.y-2),width:scaleBar.width+4,height:scaleBar.height+4}
        : {x:size-60,y:size-20,width:56,height:16},
      {x:4,y:3,width:20,height:18},
    ];
    if(goalPoint)protectedRects.push(centeredMapRect(...goalPoint,18,18));
    const deliveryMarker=deliveryTarget && !undergroundActive
      ? deliveryMapMarker(xy,deliveryTarget.destination,size) : null;
    const deliveryCheckpoint=deliveryMarker && deliveryTarget.point !== deliveryTarget.destination
      ? deliveryMapMarker(xy,deliveryTarget.point,size) : null;
    for(const point of [deliveryMarker,deliveryCheckpoint]){
      if(point)protectedRects.push(centeredMapRect(point.x,point.y,16,16));
    }
    const undergroundBadge=undergroundActive?undergroundBadgeText(underground):'';
    if(undergroundActive){
      const est=measureUndergroundMapBadge(null,underground,{width:size,y:5,font:canvasFont(10,700)});
      if(est)protectedRects.push({x:est.x,y:Math.max(0,est.y-1),width:est.width,height:est.height+2});
    }
    const marker=layoutNextStop(route,getJourney().exploration?.current(),data.explorationV1?.active,xy,size,protectedRects);
    updateNextStopLabel($('mini-next-stop'),marker);
    const nextTurn=!arrived&&!undergroundActive&&routePoints?.length>=3?computeMinimapNextTurn(routePoints,state):null;
    const nextTurnPoint=nextTurn?xy(nextTurn.x,nextTurn.z):null;
    const nextTurnOnMap=Boolean(nextTurnPoint&&nextTurnPoint[0]>=10&&nextTurnPoint[1]>=10&&nextTurnPoint[0]<=size-10&&nextTurnPoint[1]<=size-10&&Math.hypot(nextTurnPoint[0]-playerX,nextTurnPoint[1]-playerY)>14);
    const mergedMini=undergroundActive?null:getSurfaceMiniPois();
    const goalSig=goalPoint?`${goalPoint[0]},${goalPoint[1]}`:'';
    const markerSig=marker?`${marker.x},${marker.y},${marker.angle??''},${marker.label??''}`:'';
    const deliveryMarkerSig=deliveryMarker?`${deliveryMarker.x},${deliveryMarker.y},${deliveryMarker.angle},${deliveryMarker.offMap?1:0}`:'';
    const deliveryCheckpointSig=deliveryCheckpoint?`${deliveryCheckpoint.x},${deliveryCheckpoint.y},${deliveryCheckpoint.angle},${deliveryCheckpoint.offMap?1:0}`:'';
    const nextTurnSig=nextTurnOnMap?`${nextTurnPoint[0]},${nextTurnPoint[1]}`:'';
    const layerSig=undergroundActive
      ?`u:${underground.level??''}\x1f${underground.spaceId??''}\x1f${undergroundBadge}\x1f${underground.passages.length}\x1f${underground.exits?.length??0}`
      :`s:${streetMiniVersion}`;
    const frameKey=`${baseKey}\x1d${viewCx}\x1d${viewCz}\x1d${state.x}\x1d${state.z}\x1d${state.yaw}\x1d${trail?.revision??''}\x1d${goalSig}\x1d${discoveriesSig}\x1d${markerSig}\x1d${deliveryMarkerSig}\x1d${deliveryCheckpointSig}\x1d${nextTurnSig}\x1d${layerSig}`;
    if(frameKey===miniFrameKey && miniSegmentsKey[0]===routePoints)return;
    miniFrameKey=frameKey;
    if(!miniBase||miniBaseKey!==baseKey){
      miniBaseKey=baseKey;
      miniBase??=document.createElement('canvas');
      miniBase.width=Math.ceil(extent*dpr);miniBase.height=Math.ceil(extent*dpr);
      const c=miniBase.getContext('2d'),xy=mapProjection(cx,cz,scale,extent,extent);
      c.setTransform(dpr,0,0,dpr,0,0);c.fillStyle='#a8b58b';c.fillRect(0,0,extent,extent);
      function path(points, close = false) { c.beginPath();points.forEach((p, i) => { const q = Array.isArray(p) ? xy(p[0], p[1]) : xy(p.x, p.z);i ? c.lineTo(...q) : c.moveTo(...q); });if (close) c.closePath(); }
      const local = world.getLocalMap();
      for (const water of local.water) { path(water.polygon, true);for (const hole of water.holes || []) { const q = xy(...hole[0]);c.moveTo(...q);hole.slice(1).forEach((p) => c.lineTo(...xy(...p)));c.closePath(); }c.fillStyle = '#73aeb6';c.fill('evenodd'); }
      for(const ground of COMPOUND_DRY_GROUND){path(ground.polygon,true);for(const hole of ground.holes??[]){c.moveTo(...xy(...hole[0]));hole.slice(1).forEach(p=>c.lineTo(...xy(...p)));c.closePath();}c.fillStyle='#a8b58b';c.fill('evenodd');}
      for(const area of local.areas??[]){path(area.polygon,true);for(const hole of area.holes??[]){c.moveTo(...xy(...hole[0]));hole.slice(1).forEach(p=>c.lineTo(...xy(...p)));c.closePath();}c.fillStyle='#ded6bc';c.fill('evenodd');}
      for (const road of local.roads) { path(road.points);c.lineWidth = Math.max(1.3, Math.min(14, road.width * scale));c.lineCap = 'round';c.strokeStyle = road.tunnel ? '#adb1a0' : '#ded6bc';c.stroke(); }
      // Include the overscan canvas plus the .7 px stroke and miter joins.
      const radius=(extent/2+5)/scale;
      for (const b of local.buildings) {
        if(!buildingIntersectsMinimap(b.polygon,cx,cz,radius,buildingBounds))continue;
        path(b.polygon, true);for (const hole of b.holes || []) { c.moveTo(...xy(...hole[0]));hole.slice(1).forEach((p) => c.lineTo(...xy(...p)));c.closePath(); }c.fillStyle = '#8c9691';c.fill('evenodd');c.strokeStyle = '#6d7d77';c.lineWidth = .7;c.stroke(); }
    }
    if(canvas.width!==pixels||canvas.height!==pixels){canvas.width=pixels;canvas.height=pixels;}
    const c=canvas.getContext('2d');c.setTransform(dpr,0,0,dpr,0,0);
    const miniBadgeRect=undergroundActive?measureUndergroundMapBadge(c,underground,{width:size,y:5,font:canvasFont(10,700)}):null;
    if(miniBadgeRect)protectedRects.push(miniBadgeRect);
    c.drawImage(miniBase,-padding+(cx-viewCx)*scale,-padding+(cz-viewCz)*scale,miniBase.width/dpr,miniBase.height/dpr);
    if(undergroundActive)drawUndergroundMapLayer(c,underground,{project:xy,width:size,height:size,font:canvasFont(9,700),protectedRects,exits:false});
    const segmentKey=[routePoints,trail?.revision,viewCx,viewCz,size,scaleKey];
    if(segmentKey.some((value,i)=>value!==miniSegmentsKey[i])){
      miniSegmentsKey=segmentKey;
      miniRoute=visibleMapSegments(routePoints??[],xy,size,size);
      miniTrail=visibleMapSegments(trail?.points()??[],xy,size,size);
    }
    drawMapNavigation(c,miniRoute,miniTrail);
    const rawTrackedId=goal?.poiId??goal?.id??null;
    const trackedId=mergedMini?mergedMini.resolveTrackedId(rawTrackedId):rawTrackedId;
    const poiAvoidRects=undergroundActive?[]:[
      ...protectedRects,
      ...(nextTurnOnMap?[centeredMapRect(nextTurnPoint[0],nextTurnPoint[1],16,16)]:[]),
    ];
    const initialPois=filterMinimapPois(mergedMini?mergedMini.pois:pois,{
      project:xy,
      size,
      trackedId,
      maxCount:6,
      minSpacingPx:28,
      avoidRects:poiAvoidRects,
      avoidSegments:undergroundActive?[]:miniRoute,
      goalPoint:undergroundActive?null:goalPoint,
    });
    if(marker)protectedRects.push(centeredMapRect(marker.x,marker.y,24,24));
    const protectedSegments=miniRoute;
    const {visiblePois,metroMarkers}=undergroundActive
      ? {
          visiblePois:initialPois,
          metroMarkers:layoutMetroMarkers(SURFACE_METRO_EXITS,{project:xy,width:size,height:size,protectedRects,protectedSegments}),
        }
      : resolveMinimapPoisAndMetro({
          visiblePois:initialPois,
          trackedId,
          exits:SURFACE_METRO_EXITS,
          project:xy,
          size,
          protectedRects,
          protectedSegments,
        });
    for (const item of visiblePois) {
      paintMiniIcon(c, item, Boolean(data.discoveries[item.poi.id]));
    }
    drawMetroMarkers(c,metroMarkers,{width:size,height:size,font:canvasFont(10,700)});
    if(nextTurnOnMap)drawMinimapNextTurn(c,nextTurnPoint[0],nextTurnPoint[1],nextTurn.headingRad);
    if(goalPoint){c.save();c.translate(...goalPoint);c.rotate(Math.PI/4);
      c.fillStyle='#ffd56c';c.fillRect(-4,-4,8,8);c.strokeStyle='#242a31';c.strokeRect(-4,-4,8,8);c.restore();}
    if(deliveryMarker)paintDeliveryMarker(c,deliveryMarker,false);
    if(deliveryCheckpoint && (!deliveryMarker.offMap || Math.hypot(deliveryCheckpoint.x-deliveryMarker.x,deliveryCheckpoint.y-deliveryMarker.y)>10)){
      paintDeliveryMarker(c,deliveryCheckpoint,true);
    }
    drawMinimapHeadingCone(c, playerX, playerY, state.yaw);
    c.save();c.translate(playerX, playerY);c.rotate(state.yaw);c.beginPath();c.moveTo(0, -9);c.lineTo(6, 7);c.lineTo(0, 3);c.lineTo(-6, 7);c.closePath();c.fillStyle = '#fff9e6';c.fill();c.strokeStyle = '#283a38';c.lineJoin = 'round';c.lineWidth = 2;c.stroke();c.restore();
    if(undergroundActive)drawUndergroundMapLayer(c,underground,{project:xy,width:size,height:size,font:canvasFont(9,700),protectedRects,passages:false});
    c.fillStyle = '#253b37';c.font = canvasFont(12,700);c.fillText(t('北'), 9, 17);
    c.fillStyle = '#f5eccc';c.fillRect(scaleBar.x, scaleBar.y, scaleBar.width, scaleBar.height);
    c.fillStyle = '#354740';c.font = canvasFont(10);
    if(scaleBar.centered){
      c.save();c.textAlign='center';c.textBaseline='middle';
      c.fillText(scaleBar.label, scaleBar.x + scaleBar.width / 2, scaleBar.y + scaleBar.height / 2);
      c.restore();
    }else{
      c.fillText(scaleBar.label, size - 52, size - 8);
    }
    if(undergroundActive)drawUndergroundMapBadge(c,underground,{width:size,y:5,font:canvasFont(10,700)});
    if(marker)drawNextStop(c,marker);
    paintPhoneMap($('phone-live-map'), canvas);
  }
  function setPoiVisuals(value){poiVisuals=value;poiVisualsVersion++;stampsSig=postcardsSig=placesSig=null;if(world&&getJourney())update(world.getState());}
  function setPack6Art(value){pack6Art=value;pack6ArtVersion++;encountersSig=null;if(world&&getJourney())update(world.getState());}
  function setArrivalBanner(event){
    const banner=$('arrival-banner');
    const message=event?`${event.kind==='discovery'?t('到访'):t('进入')} · ${t(event.name)}`:'';
    if(banner.hidden!==!event)banner.hidden=!event;
    if(banner.textContent!==message)banner.textContent=message;
  }
  function setGuideContent(content){
    ({narratives,narrativesEn,audioGuidesV2,audioGuidesEn,poiVisuals}=content);
    guideContentVersion++;
    poiVisualsVersion++;
    taskListSig=stampsSig=postcardsSig=placesSig=null;
  }
  return {update,updateBuildingPlate,syncRideHud:rideHud.update,setPoiVisuals,setPack6Art,setArrivalBanner,setGuideContent,
    closePhone:phone?.closePhone,
    placePhoneDelivery:phone?.placePhoneDelivery,
    toggleSound:options=>audioControls?.toggle(options),
    syncAudioControls:()=>audioControls?.sync(),
    syncLifeToolbar:lifeState=>syncLifeToolbar(globalThis.document,lifeState),
    syncStreetDiscovery:(state,context)=>streetDiscovery.update(state,context),
    resetLocale(){taskListSig=taskSummarySig=stampsSig=encountersSig=subjectsSig=postcardsSig=placesSig=null;statsSignature=miniFrameKey='';buildingPlateSignature=null;selectedChapters.clear();streetDiscovery.resetLocale();},
    dispose(){
      stopClearance?.();
      streetDiscovery.dispose();
      phone?.closePhone();
      audioControls?.dispose();
      rideHud.dispose();
      listeners.abort();miniBase=null;miniRoute=[];miniTrail=[];
      cachedStreetRaw=null;cachedMergedMini=null;
      cachedJourneyRef=null;cachedJourneyContentRev=-1;
      clearBuildingPlateFadeTimer();
      if(buildingPlateMounted&&buildingPlateNode){
        buildingPlateNode.remove?.();
      }else{
        const plate=$('building-plate');
        if(plate&&!plate.hidden)plate.hidden=true;
      }
      buildingPlateNode=null;buildingPlateMounted=false;buildingPlateSignature=null;buildingPlateBuildingId=null;
      const canvas=$('mini-map');canvas.width=canvas.height=0;
      updateNextStopLabel($('mini-next-stop'),null);
    },
  };
}

export function completionReceiptText(receipt) {
  if (receipt.kind==='photo') return {
    title:t('照片印章已齐全'),
    detail:message`已收录 ${PHOTO_LOOKOUTS.length}/${PHOTO_LOOKOUTS.length} 枚照片印章`,
  };
  const itinerary=ITINERARIES.find(item=>item.id===receipt.id);
  return {
    title:message`已完成：${itinerary.title}`,
    detail:message`已到达 ${itinerary.stops.length}/${itinerary.stops.length} 站`,
  };
}

function eggHeatText({labelZh,labelEn,remainingSec}){
  const heat=localizedPack(labelZh,labelEn);
  return remainingSec?heat+localizedPack(` · 约 ${remainingSec} 秒后放凉`,` · cools in ~${remainingSec}s`):heat;
}

// Cooling changes independently of the save. Keep the passport controls mounted.
export function syncPassportEggHeat(journey,nowMs){
  write($('passport-egg-heat'),eggHeatText(storyContent.getSteamedEggStatus(journey,nowMs)));
}

export function storyArchiveMarkup(data,{playerPos,nowMs}={}){
  const local=value=>escape(localizedText(value));
  const located=Number.isFinite(playerPos?.x)&&Number.isFinite(playerPos?.z);
  function distanceTo({anchor}){
    if(!located)return '';
    const {label,distance}=bearingTo(playerPos,anchor);
    const metres=Math.round(distance);
    const direction=metres?`${escape(t(label))} `:'';
    return ` · ${direction}${local({zh:`直线约 ${metres} 米`,en:`~${metres} m straight-line`})}`;
  }
  let errand='';
  if(located&&data.quests?.['steamed-egg']?.status==='carrying'){
    const egg=storyContent.getSteamedEggStatus({getQuest:id=>data.quests[id]},nowMs);
    const heat=`<span id="passport-egg-heat">${escape(eggHeatText(egg))}</span>`;
    const destination=local({zh:'（6D 门厅）',en:' (6D foyer)'});
    errand=`<p>${local(storyContent.STORY_QUESTS['steamed-egg'].title)} · ${heat} → ${local(NAMED_NPCS.chen.name)}${destination}${distanceTo(NAMED_NPCS.chen)}</p>`;
  }
  const neighbours=Object.entries(NAMED_NPCS).map(([id,npc])=>{
    const memory=data.npcMemory?.[id]??{};
    const notes=[memory.met?'记得初次见面':'尚未相识'];
    if(memory.firstChoice)notes.push(memory.firstChoice==='egg-first'?'记得先送蒸蛋':'记得先拍暮色');
    if(memory.eggDelivered)notes.push('记得送达的蒸蛋');
    if(memory.photoTier)notes.push('记得收到的照片');
    if(memory.completed)notes.push('已收进画册');
    return `<li><strong>${local(npc.name)}</strong>${distanceTo(npc)} · ${notes.map(note=>escape(t(note))).join(' · ')}</li>`;
  }).join('');
  const archives=(storyContent.STORY_ARCHIVES??[]).filter(entry=>data.unlocks?.[entry.id]).map(entry=>
    `<article><h4>${local(entry.title)}</h4><small>${local(entry.era)}</small><svg viewBox="0 0 240 68" role="img" aria-label="${escape(t('档案插画：地下茶摊的收摊灯'))}"><rect width="240" height="68" fill="#3c4446"/><path d="M0 58h145v-7h16v-7h16v-7h16v-7h16v-7h31v45H0z" fill="#87877b"/><path d="M22 30h87v6H22zm8 15h67v8H30zm4 8h5v12h-5zm54 0h5v12h-5z" fill="#b78a66"/><path d="M65 0v17" stroke="#e2bc7c"/><path d="m57 23 5-7h7l5 7z" fill="#ffd997"/><path d="M51 28h29l12 16H39z" fill="#eab766" opacity=".35"/></svg><p>${local(entry.body)}</p><small>${local(entry.note)}</small></article>`).join('');
  const act=storyContent.ACT2_QUEST,quest=data.quests?.[act?.id];
  const savedGoals=act&&quest?act.goals.filter(goal=>quest.photos?.[goal.id]):[];
  const goals=savedGoals.map(goal=>`<li>✓ ${local(goal.detail)}</li>`).join('');
  const portfolio=goals?`<h4>${local(act.title)} · ${savedGoals.length}/${act.goals.length}</h4><ul>${goals}</ul>`:'';
  const earned=Boolean(data.unlocks?.['changsha-light-collector-badge']);
  const badge=earned?`<article id="changsha-light-collector-badge" class="collector-badge earned"><strong>${escape(t('长沙光影收藏家徽章'))}</strong><p>${escape(t('已获得'))}</p></article>`:'';
  return `<h3>${escape(t('街坊记忆与老城档案'))}</h3>${errand}<ul>${neighbours}</ul>${archives}${portfolio}${badge}`;
}

export function renderPassport({ledger,progress,milestones,photoCollection,storyData,playerPos}) {
  const button=(action,label,{value='',disabled=false}={}) =>
    `<button type="button" class="secondary" data-passport="${action}" data-value="${escape(value)}" ${disabled?'disabled':''}>${escape(label)}</button>`;
  const {active,completed}=progress;
  const receipts=ITINERARIES.filter(item=>completed[item.id]).map(({id})=>({kind:'itinerary',id,...completed[id]}));
  if(photoCollection)receipts.push({kind:'photo',...photoCollection});
  $('passport-completions').hidden=!receipts.length;
  $('passport-receipts').innerHTML=receipts.map(receipt=>{
    const {title,detail}=completionReceiptText(receipt);
    const date=receipt.at?new Intl.DateTimeFormat(getLocale(),{dateStyle:'medium'}).format(new Date(receipt.at)):null;
    return `<li data-completion="${receipt.id??'photo'}"><strong>${escape(title)}</strong><small>${escape(detail)}${date?` · <time datetime="${escape(receipt.at)}">${escape(date)}</time>`:''}</small>${receipt.kind==='itinerary'?button('finale',t('查看路线记录'),{value:receipt.id}):''}</li>`;
  }).join('');
  $('passport-summary').textContent=message`出行地图收录 ${ledger.total} 处地点`;
  $('passport-districts').innerHTML=ledger.rows.map(row=>{
    const details=message`到访 ${row.visited}/${row.total}${row.children?message` · ${row.children} 个子地点`:''}${row.walked?t(' · 已留足迹'):''}`;
    return `<li>${row.open?button('district',t(playerDistrict(row.name)),{value:row.name}):escape(t(playerDistrict(row.name)))} <small>${row.open?details:t('当前版本未开放')}</small></li>`;
  }).join('');
  $('passport-discoveries').textContent=ledger.alongWay.map(place=>t(place.name)).join(getLocale()==='en'?', ':'、')||t('暂无记录');
  if(storyData?.streetFinds){
    let streetFinds=$('passport-street-finds');
    if(!streetFinds){
      streetFinds=document.createElement('section');
      streetFinds.id='passport-street-finds';
      streetFinds.className='passport-section';
      $('passport-discoveries').parentElement.after(streetFinds);
    }
    const finds=storyData?.streetFinds;
    const food=[['stinky-tofu',t('臭豆腐')],['rice-noodles',t('长沙米粉')]]
      .map(([id,name])=>[name,finds?.food?.[id]]);
    const catches=RIVER_CATCH_POOL.map(item=>[localizedPack(item.name,item.nameEn),finds?.catch?.[item.id]]);
    const rows=[...food,...catches].filter(([,count])=>count>0);
    streetFinds.hidden=!rows.length;
    if(rows.length)streetFinds.innerHTML=`<h3>${escape(t('小吃与渔获'))}</h3><ul>${rows.map(([name,count])=>
      `<li>${escape(name)} × ${count}</li>`).join('')}</ul>`;
  }
  const theme=ITINERARIES.find(item=>item.id===active?.id);
  const controls=theme?[
    button('go',t('前往本站'),{disabled:!active.order[active.index]||Boolean(active.receipts[active.order[active.index]])}),
    button('next',t('下一站'),{disabled:!active.order[active.index]}),
    button('pause',t('暂停'),{disabled:active.paused}),
    button('end',t('结束')),
    ...(!active.order[active.index]&&active.order.some(key=>!active.receipts[key])?[button('retry',t('重访跳过站点'))]:[]),
  ].join(''):'';
  $('passport-itineraries').innerHTML=theme?`<h4>${escape(t(theme.title))}${active.paused&&active.order[active.index]?t(' · 已暂停'):''}</h4><p>${escape(itineraryChapter(theme.id).intro)}</p><div class="passport-actions">${controls}</div><ol>${active.order.map((key,i)=>{
    const stop=theme.stops.find(item=>item.key===key);
    const status=active.receipts[key]?t('已到达'):i<active.index?t('已跳过'):i===active.index?t('本站'):t('待到达');
    const reflection=i===active.index||active.receipts[key]?itineraryChapter(theme.id,key).reflection:'';
    return `<li>${escape(t(stop.name))} <small>${status}</small>${reflection?`<p class="chapter-reflection">${escape(reflection)}</p>`:''}${i>active.index?` ${button('up',t('上移'),{value:key,disabled:i===active.index+1})} ${button('down',t('下移'),{value:key,disabled:i===active.order.length-1})}`:''}</li>`;
  }).join('')}</ol>`:ITINERARIES.map(item=>button('start',message`${item.title} · ${item.stops.length} 站${completed[item.id]?t(' · 已完成'):''}`,{value:item.id})).join(' ');
  if(storyData){
    let section=$('passport-story-archive');
    if(!section){
      section=document.createElement('section');section.id='passport-story-archive';
      $('passport-milestones').after(section);
    }
    section.innerHTML=storyArchiveMarkup(storyData,{playerPos});
  }
  $('passport-milestones').innerHTML=milestones.map(goal=>
    `<li><strong>${escape(t(goal.title))}</strong> <span>${goal.done?'✓ ':''}${goal.progress}/${goal.target}</span><small>${escape(t(goal.detail))}</small></li>`).join('');
}
