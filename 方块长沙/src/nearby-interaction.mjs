import {formatInteractionPrompt} from './actor-interaction.mjs';

const DEFAULT_FALLBACK_MESSAGE = '走近一位路人，再按 E 打个招呼。';
const DEFAULT_MAX_DISTANCE = 90;
const DEFAULT_MAX_LEVEL_DIFF = 2.5;
const CLOSE_BEHIND_DISTANCE = 4;

export function classifyRelativeDirection(dx, dz, yaw = 0) {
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

export function describeNearestInteractableHint({
  player,
  npcs = [],
  streetSpots = [],
  touch = false,
  maxDistance = DEFAULT_MAX_DISTANCE,
  maxLevelDifference = DEFAULT_MAX_LEVEL_DIFF,
} = {}) {
  const fallback = formatInteractionPrompt(DEFAULT_FALLBACK_MESSAGE, {touch});
  if (!player || !Number.isFinite(player.x) || !Number.isFinite(player.y) || !Number.isFinite(player.z)) {
    return fallback;
  }
  const yaw = Number.isFinite(player.yaw) ? player.yaw : 0;
  let nearest = null;

  const consider = (kind, pos) => {
    if (Math.abs(pos.y - player.y) > maxLevelDifference) return;
    const dx = pos.x - player.x;
    const dz = pos.z - player.z;
    const distance = Math.hypot(dx, dz);
    if (!Number.isFinite(distance) || distance > maxDistance) return;
    if (!nearest || distance < nearest.distance) {
      nearest = {kind, dx, dz, distance};
    }
  };

  for (const npc of npcs) {
    if (!isMountedNpc(npc)) continue;
    consider('npc', readPosition(npc));
  }
  for (const spot of streetSpots) {
    if (!isInteractableSpot(spot)) continue;
    consider('spot', readPosition(spot));
  }

  if (!nearest) return fallback;

  const direction = classifyRelativeDirection(nearest.dx, nearest.dz, yaw);
  if (nearest.distance <= CLOSE_BEHIND_DISTANCE && direction === '身后') {
    return nearest.kind === 'npc'
      ? '身后就有位路人，转身即可互动。'
      : '身后就有街头摊位，转身即可互动。';
  }

  const meters = Math.max(1, Math.round(nearest.distance));
  if (nearest.kind === 'npc') {
    return touch
      ? `${direction}约 ${meters} 米有位路人，走近即可打招呼。`
      : `${direction}约 ${meters} 米有位路人，走近即可按 E 打招呼。`;
  }
  return touch
    ? `${direction}约 ${meters} 米有街头摊位，走近即可互动。`
    : `${direction}约 ${meters} 米有街头摊位，走近即可按 E 互动。`;
}
