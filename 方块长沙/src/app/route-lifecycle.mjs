/**
 * Route planning lifecycle, request-generation toast ownership, and arrival hint formatting.
 * Kept pure (no DOM imports) so app.mjs and unit tests share identical semantics.
 */

export function createRouteLifecycle({
  showToast = () => {},
  clearToast = () => {},
  cancelPlan = () => {},
} = {}) {
  let requestId = 0;
  let toastOwnerId = null;

  function beginPlanning(label = '正在沿真实道路规划路线…') {
    const id = ++requestId;
    toastOwnerId = id;
    showToast(label, { requestId: id });
    return id;
  }

  function isCurrent(id) {
    return id === requestId;
  }

  function finishPlanning(id) {
    if (toastOwnerId === id) {
      toastOwnerId = null;
      clearToast();
    }
  }

  function cancelAll() {
    requestId += 1;
    if (toastOwnerId !== null) {
      toastOwnerId = null;
      clearToast();
    }
    cancelPlan();
    return requestId;
  }

  function invalidateForSettlement() {
    return cancelAll();
  }

  function invalidateForRide() {
    return cancelAll();
  }

  function currentId() {
    return requestId;
  }

  function currentToastOwnerId() {
    return toastOwnerId;
  }

  return {
    beginPlanning,
    isCurrent,
    finishPlanning,
    cancelAll,
    invalidateForSettlement,
    invalidateForRide,
    currentId,
    currentToastOwnerId,
  };
}

/**
 * Normalize a fallback/lastReachablePoint while preserving elevation (y/layer) and reason.
 */
export function normalizeReachableFallback(result, target = null) {
  const pt = result?.lastReachablePoint;
  if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.z)) return null;
  const fallback = {
    x: pt.x,
    z: pt.z,
    distance: result?.lastReachableDistance,
    targetId: target?.id ?? null,
    name: target?.name ?? '',
  };
  if (Number.isFinite(pt.y)) fallback.y = pt.y;
  if (pt.layer !== undefined) fallback.layer = pt.layer;
  if (result?.reason) fallback.reason = result.reason;
  if (pt.reason) fallback.pointReason = pt.reason;
  return fallback;
}

/**
 * Format a natural, player-facing arrival hint instead of dev-sounding
 * "终点距来源地图点约 XX 米，请寻找实际入口。".
 */
export function formatDestinationHint(route, {
  t = s => s,
  localizedText = o => o.zh,
  alreadyWalking = false,
} = {}) {
  if (route?.targetKind === 'surface-return') {
    return t('沿现有通道与楼梯返回地面。');
  }
  if (route?.targetKind === 'scenic-observation') {
    return localizedText({
      zh: '终点位于该地点的公共步道上。',
      en: 'The route ends on the public path at this location.',
    });
  }
  if (route?.destination?.role === 'entrance') {
    return t('终点位于已建公共入口前。');
  }
  if (Number(route?.targetSnapDistance) > 4) {
    return alreadyWalking
      ? t('余下最后一段请步行进入。')
      : t('沿步道走到附近，最后一段请步行。');
  }
  return t('终点位于来源位置附近道路。');
}
