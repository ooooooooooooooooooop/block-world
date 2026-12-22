import {formatInteractionPrompt} from './actor-interaction.mjs';

const DEFAULT_FALLBACK_MESSAGE = '走近一位路人，再按 E 打个招呼。';
const DEFAULT_MAX_DISTANCE = 90;
const DEFAULT_MAX_LEVEL_DIFF = 2.5;
const CLOSE_BEHIND_DISTANCE = 4;
export const NEAR_DIRECTION_DEADZONE_M = 2.5;

export function classifyRelativeDirection(dx, dz, yaw = 0, { deadzoneMeters = 0 } = {}) {
  const distance = Math.hypot(dx, dz);
  if (deadzoneMeters > 0 && Number.isFinite(distance) && distance < deadzoneMeters) {
    return '';
  }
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
  if (angle < -octant && angle >= -3 * octant) return '左前方';
  if (angle > 3 * octant && angle <= 5 * octant) return '右侧';
  if (angle < -3 * octant && angle >= -5 * octant) return '左侧';
  return '身后';
}

export function classifyStableRelativeDirection(dx, dz, yaw = 0, { deadzoneMeters = NEAR_DIRECTION_DEADZONE_M } = {}) {
  return classifyRelativeDirection(dx, dz, yaw, { deadzoneMeters });
}

function readPosition(target) {
  const pos = target?.root?.position ?? target?.position ?? target;
  if (!pos || !Number.isFinite(pos.x) || !Number.isFinite(pos.y) || !Number.isFinite(pos.z)) return null;
  return pos;
}

function isMountedNpc(npc) {
  if (!npc || npc.mounted === false || npc.disposed === true) return false;
  if (npc.root && 'parent' in npc.root && npc.root.parent === null) return false;
  return Boolean(readPosition(npc));
}

function isInteractableSpot(spot) {
  if (!spot || spot.mounted === false || spot.decorative === true) return false;
  if (spot.kind === 'decoration' || spot.category === 'decoration') return false;
  return Boolean(readPosition(spot));
}

function describeDeliveryTargetHint(delivery, player, touch, yaw) {
  const pos = readPosition(delivery?.point ?? delivery?.target ?? delivery);
  if (!pos) return null;
  const dx = pos.x - player.x;
  const dz = pos.z - player.z;
  const distance = Math.hypot(dx, dz);
  if (!Number.isFinite(distance)) return null;
  const stage = delivery?.deliveryStage ?? delivery?.stage ?? '';
  const isDropoff = delivery?.isDropoff !== false;
  const pointLabel = isDropoff ? '交货点' : '途经点';
  const shopTag = delivery?.shopName ? `「${delivery.shopName}」` : '';
  const dropoffSuffix = isDropoff && delivery?.dropoffHint ? `（${delivery.dropoffHint}）` : '';

  if (stage === 'ready') {
    return touch
      ? `已在${shopTag}${pointLabel}${dropoffSuffix}停稳，点击「交货」即可结算。`
      : `已在${shopTag}${pointLabel}${dropoffSuffix}停稳，按 E 或点击「交货」即可结算。`;
  }
  if (stage === 'parking') {
    const pct = Number.isFinite(delivery?.parkProgress) ? Math.round(Math.max(0, Math.min(1, delivery.parkProgress)) * 100) : null;
    const progressText = pct !== null ? `（${pct}%）` : '';
    return `已在${shopTag}${pointLabel}附近，保持静止停稳${progressText}即可交货。`;
  }
  if (stage === 'awaiting-ack') {
    return `正在确认${pointLabel}，请稍候或点击重试检查点。`;
  }
  if (stage === 'threshold-short') {
    const remM = Number.isFinite(delivery?.remaining?.distanceMeters) ? Math.ceil(delivery.remaining.distanceMeters) : 0;
    const remS = Number.isFinite(delivery?.remaining?.timeMs) ? Math.ceil(delivery.remaining.timeMs / 1000) : 0;
    if (remM > 0) return `已近${pointLabel}，还差约 ${remM} 米有效路程，沿路段续行后再停稳交货。`;
    if (remS > 0) return `已近${pointLabel}，还需沿路段行进约 ${remS} 秒后再停稳交货。`;
  }
  if (distance < NEAR_DIRECTION_DEADZONE_M) {
    return isDropoff
      ? (touch ? `已到${shopTag}交货点附近${dropoffSuffix}，停稳后即可点击交货。` : `已到${shopTag}交货点附近${dropoffSuffix}，停稳后即可按 E 或点击交货。`)
      : `已到${pointLabel}附近，继续沿路线前往交货点。`;
  }
  const direction = classifyStableRelativeDirection(dx, dz, yaw);
  const meters = Math.max(1, Math.round(distance));
  return `${direction ? `${direction}约 ` : '约 '}${meters} 米为${shopTag}${pointLabel}${dropoffSuffix}。`;
}

export function describeNearestInteractableHint({
  player,
  npcs = [],
  streetSpots = [],
  delivery = null,
  touch = false,
  maxDistance = DEFAULT_MAX_DISTANCE,
  maxLevelDifference = DEFAULT_MAX_LEVEL_DIFF,
} = {}) {
  const fallback = formatInteractionPrompt(DEFAULT_FALLBACK_MESSAGE, {touch});
  if (!player || !Number.isFinite(player.x) || !Number.isFinite(player.y) || !Number.isFinite(player.z)) {
    return fallback;
  }
  const yaw = Number.isFinite(player.yaw) ? player.yaw : 0;
  if (delivery) {
    const deliveryHint = describeDeliveryTargetHint(delivery, player, touch, yaw);
    if (deliveryHint) return deliveryHint;
  }
  let nearest = null;

  const consider = (kind, pos, spot = null) => {
    if (Math.abs(pos.y - player.y) > maxLevelDifference) return;
    const dx = pos.x - player.x;
    const dz = pos.z - player.z;
    const distance = Math.hypot(dx, dz);
    if (!Number.isFinite(distance) || distance > maxDistance) return;
    if (!nearest || distance < nearest.distance) {
      nearest = {kind, dx, dz, distance, spot};
    }
  };

  for (const npc of npcs) {
    if (!isMountedNpc(npc)) continue;
    consider('npc', readPosition(npc));
  }
  for (const spot of streetSpots) {
    if (!isInteractableSpot(spot)) continue;
    consider('spot', readPosition(spot), spot);
  }

  if (!nearest) return fallback;

  const spotName = typeof nearest.spot?.counterLabel === 'string' && nearest.spot.counterLabel.trim()
    ? nearest.spot.counterLabel.trim()
    : (typeof nearest.spot?.name === 'string' && nearest.spot.name.trim() ? nearest.spot.name.trim() : '');
  const isShopCounter = Boolean(
    spotName && (nearest.spot?.kind === 'tea' || nearest.spot?.kind === 'food' || nearest.spot?.kind === 'shop' || nearest.spot?.counterLabel)
  );
  const direction = classifyRelativeDirection(nearest.dx, nearest.dz, yaw);
  if (nearest.distance <= CLOSE_BEHIND_DISTANCE && direction === '身后') {
    if (nearest.kind === 'npc') return '身后就有位路人，转身即可互动。';
    return isShopCounter
      ? `身后就是「${spotName}」柜台，转身即可查看商品并点单。`
      : '身后就有街头摊位，转身即可互动。';
  }

  const meters = Math.max(1, Math.round(nearest.distance));
  if (nearest.kind === 'npc') {
    return touch
      ? `${direction}约 ${meters} 米有位路人，走近即可打招呼。`
      : `${direction}约 ${meters} 米有位路人，走近即可按 E 打招呼。`;
  }
  if (isShopCounter) {
    return touch
      ? `${direction}约 ${meters} 米有「${spotName}」柜台，走近即可查看商品并点单。`
      : `${direction}约 ${meters} 米有「${spotName}」柜台，走近即可按 E 查看商品并点单。`;
  }
  return touch
    ? `${direction}约 ${meters} 米有街头摊位，走近即可互动。`
    : `${direction}约 ${meters} 米有街头摊位，走近即可按 E 互动。`;
}
