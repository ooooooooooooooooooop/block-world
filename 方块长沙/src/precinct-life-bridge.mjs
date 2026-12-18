import * as DefaultTHREE from 'three';
import {
  CAMPUS_PRECINCTS,
  isInsideCampusZone,
} from './campus-precincts.mjs';
import {
  buildCampusFacilities,
  listCanteenMenu,
  listCampusShopItems,
} from './campus-facilities.mjs';
import { HOSPITAL_PRECINCTS } from './hospital-precincts.mjs';
import {
  listHospitalServices,
  createHospitalFacilityKit,
} from './hospital-facilities.mjs';
import {
  CAMPUS_BASKETBALL_CONFIG,
  CAMPUS_TRACK_CONFIG,
  HOSPITAL_FREE_EXPERIENCES,
  evaluateBasketballShot,
  settleBasketballSession,
  evaluateTrack400mRun,
  listHospitalSupplies,
  quoteHospitalSupplyPurchase,
  triggerHospitalFreeExperience,
} from './campus-hospital-play.mjs';

const DEFAULT_LOAD_RADIUS_M = 450;
const DEFAULT_UNLOAD_RADIUS_M = 650;
const DEFAULT_HOSPITAL_INTERACT_RADIUS_M = 120;

function extractXZ(pos) {
  if (!pos || typeof pos !== 'object') return null;
  if (Array.isArray(pos)) {
    if (pos.length < 2) return null;
    const x = Number(pos[0]);
    const z = Number(pos.length >= 3 ? pos[2] : pos[1]);
    return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null;
  }
  const { x, z } = pos;
  return typeof x === 'number' && typeof z === 'number' && Number.isFinite(x) && Number.isFinite(z)
    ? { x, z }
    : null;
}

function getCampusDistanceMeters(pt, precinct) {
  const anchors = [precinct.anchorWorld];
  if (Array.isArray(precinct.subAnchors)) {
    for (const sub of precinct.subAnchors) {
      if (sub?.anchorWorld) anchors.push(sub.anchorWorld);
    }
  }
  let minDist = Infinity;
  for (const anchor of anchors) {
    if (!anchor || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.z)) continue;
    const dist = Math.hypot(pt.x - anchor.x, pt.z - anchor.z);
    if (dist < minDist) minDist = dist;
  }
  return minDist;
}

function getHospitalDistanceMeters(pt, precinct) {
  const cx = precinct?.center?.x;
  const cz = precinct?.center?.z;
  if (!Number.isFinite(cx) || !Number.isFinite(cz)) return Infinity;
  return Math.hypot(pt.x - cx, pt.z - cz);
}

function buildCampusActions(pt, precinct) {
  const inBasketball = isInsideCampusZone(pt, precinct.id, 'basketball-courts');
  const inTrack = isInsideCampusZone(pt, precinct.id, 'track-field');
  const inPrecinct = isInsideCampusZone(pt, precinct.id);

  const actions = [
    {
      id: 'basketball-shootout',
      label: CAMPUS_BASKETBALL_CONFIG.name,
      handler: 'shootBasketball',
      active: inBasketball,
      freeToPlay: true,
      requiresUnlock: false,
      requiresPhoto: false,
      hint: '操场篮球场免费自由投篮，无需前置解锁（shootBasketball）',
    },
    {
      id: 'track-400m',
      label: CAMPUS_TRACK_CONFIG.name,
      handler: 'runTrack400m',
      active: inTrack,
      freeToPlay: true,
      requiresUnlock: false,
      requiresPhoto: false,
      hint: '400m 塑胶跑道自由开跑并记录配速（runTrack400m）',
    },
    {
      id: 'campus-canteen',
      label: `${precinct.shortName} · 学生食堂`,
      handler: 'canteenMenu',
      active: inPrecinct,
      freeToPlay: false,
      requiresUnlock: false,
      requiresPhoto: false,
      hint: '1:1 现实长沙高校食堂物价，打菜免费附赠紫菜蛋花汤',
      menuCount: listCanteenMenu().length,
    },
    {
      id: 'campus-shop',
      label: `${precinct.shortName} · 校内小卖部`,
      handler: 'shopCatalog',
      active: inPrecinct,
      freeToPlay: false,
      requiresUnlock: false,
      requiresPhoto: false,
      hint: '冰镇矿泉水 2 元、校园烤肠 3 元、老冰棍 1 元（1:1 现实物价）',
      itemCount: listCampusShopItems().length,
    },
  ];

  // Prioritize currently entered zone action first
  actions.sort((a, b) => Number(b.active) - Number(a.active));

  return {
    interactable: inPrecinct || inBasketball || inTrack,
    actions,
    prompts: actions.map(a => `${a.label}：${a.hint}`),
  };
}

function buildHospitalActions(precinct, distanceMeters) {
  const interactable = distanceMeters <= DEFAULT_HOSPITAL_INTERACT_RADIUS_M;
  const supplies = listHospitalSupplies();
  const freeExperiences = Object.values(HOSPITAL_FREE_EXPERIENCES);
  const services = listHospitalServices({ precinctCategory: precinct.category });

  const actions = [
    {
      id: 'hospital-free-experience',
      label: `${precinct.name} · 免费便民体验`,
      handler: 'triggerHospitalExperience',
      active: interactable,
      freeToUse: true,
      requiresUnlock: false,
      requiresPhoto: false,
      hint: '免费自助量血压 / 便民轮椅体验，无扣血或强制就医（triggerHospitalExperience）',
      experienceIds: freeExperiences.map(e => e.id),
    },
    {
      id: 'hospital-convenience-supply',
      label: `${precinct.name} · 便民药房/补给`,
      handler: 'quoteHospitalSupply',
      active: interactable,
      freeToUse: false,
      requiresUnlock: false,
      requiresPhoto: false,
      hint: '1:1 现实物价常备便民小物与健康服务（quoteHospitalSupply）',
      supplyCount: supplies.length,
      serviceCount: services.length,
    },
  ];

  return {
    interactable,
    actions,
    prompts: actions.map(a => `${a.label}：${a.hint}`),
  };
}

/**
 * 创建岳麓山高校片区 + 3 类医院片区按距滞回懒加载/卸载生活桥。
 * - 零新增点光源，零新增动画帧循环。
 * - 远距（如杜甫江阁）时零几何构建、零显存开销。
 * - 1:1 现实长沙物价与零前置解锁。
 */
export function createPrecinctLifeBridge({
  THREE = DefaultTHREE,
  parent = null,
  loadRadiusM = DEFAULT_LOAD_RADIUS_M,
  unloadRadiusM = DEFAULT_UNLOAD_RADIUS_M,
  sampleGroundY = null,
} = {}) {
  const safeLoadRadius =
    typeof loadRadiusM === 'number' && Number.isFinite(loadRadiusM) && loadRadiusM >= 0
      ? loadRadiusM
      : DEFAULT_LOAD_RADIUS_M;
  const safeUnloadRadius =
    typeof unloadRadiusM === 'number' && Number.isFinite(unloadRadiusM) && unloadRadiusM >= safeLoadRadius
      ? unloadRadiusM
      : Math.max(safeLoadRadius, DEFAULT_UNLOAD_RADIUS_M);

  const mounted = new Map();
  let disposed = false;

  function attachRoot(root) {
    if (root && parent && typeof parent.add === 'function') {
      parent.add(root);
    }
  }

  function detachRoot(root) {
    if (!root) return;
    if (parent && typeof parent.remove === 'function') {
      parent.remove(root);
    } else if (typeof root.removeFromParent === 'function') {
      root.removeFromParent();
    }
  }

  function mountCampus(precinct) {
    const built = buildCampusFacilities(THREE, precinct, {
      heightAt: typeof sampleGroundY === 'function' ? sampleGroundY : null,
    });
    if (!built?.ok || !built.root) return;
    attachRoot(built.root);
    mounted.set(precinct.id, {
      id: precinct.id,
      kind: 'campus',
      root: built.root,
      stats: built.stats,
      dispose: built.dispose,
    });
  }

  function mountHospital(precinct) {
    if (
      !THREE ||
      typeof THREE !== 'object' ||
      typeof THREE.Group !== 'function'
    ) {
      return;
    }
    const kit = createHospitalFacilityKit();
    const root = kit.buildPrecinctGroup(precinct);
    if (!root) {
      kit.dispose();
      return;
    }
    if (typeof sampleGroundY === 'function' && precinct.center) {
      const groundY = sampleGroundY(precinct.center.x, precinct.center.z);
      if (Number.isFinite(groundY)) {
        root.position.y = groundY;
      }
    }
    attachRoot(root);
    mounted.set(precinct.id, {
      id: precinct.id,
      kind: 'hospital',
      root,
      stats: kit.stats(),
      dispose: () => kit.dispose(),
    });
  }

  function unmountPrecinct(id) {
    const entry = mounted.get(id);
    if (!entry) return;
    detachRoot(entry.root);
    if (typeof entry.dispose === 'function') {
      entry.dispose();
    }
    mounted.delete(id);
  }

  function getMountedPrecinctIds() {
    return Array.from(mounted.keys());
  }

  function update(playerPos) {
    if (disposed) {
      return {
        ok: false,
        reason: 'disposed',
        mountedIds: [],
        mountedCount: 0,
        nearestPrecinct: null,
        nearestCampus: null,
        nearestHospital: null,
        prompts: [],
      };
    }

    const pt = extractXZ(playerPos);
    if (!pt) {
      return {
        ok: false,
        reason: 'invalid-position',
        mountedIds: getMountedPrecinctIds(),
        mountedCount: mounted.size,
        nearestPrecinct: null,
        nearestCampus: null,
        nearestHospital: null,
        prompts: [],
      };
    }

    let nearestCampus = null;
    for (const precinct of CAMPUS_PRECINCTS) {
      const distanceMeters = getCampusDistanceMeters(pt, precinct);
      const isMounted = mounted.has(precinct.id);
      if (!isMounted && distanceMeters <= safeLoadRadius) {
        mountCampus(precinct);
      } else if (isMounted && distanceMeters > safeUnloadRadius) {
        unmountPrecinct(precinct.id);
      }

      if (!nearestCampus || distanceMeters < nearestCampus.distanceMeters) {
        const info = buildCampusActions(pt, precinct);
        nearestCampus = {
          id: precinct.id,
          name: precinct.name,
          shortName: precinct.shortName,
          kind: 'campus',
          distanceMeters: Number(distanceMeters.toFixed(3)),
          mounted: mounted.has(precinct.id),
          interactable: info.interactable || distanceMeters <= precinct.radiusMeters,
          actions: info.actions,
          prompts: info.prompts,
        };
      }
    }

    let nearestHospital = null;
    for (const precinct of HOSPITAL_PRECINCTS) {
      const distanceMeters = getHospitalDistanceMeters(pt, precinct);
      const isMounted = mounted.has(precinct.id);
      if (!isMounted && distanceMeters <= safeLoadRadius) {
        mountHospital(precinct);
      } else if (isMounted && distanceMeters > safeUnloadRadius) {
        unmountPrecinct(precinct.id);
      }

      if (!nearestHospital || distanceMeters < nearestHospital.distanceMeters) {
        const info = buildHospitalActions(precinct, distanceMeters);
        nearestHospital = {
          id: precinct.id,
          name: precinct.name,
          kind: 'hospital',
          category: precinct.category,
          distanceMeters: Number(distanceMeters.toFixed(3)),
          mounted: mounted.has(precinct.id),
          interactable: info.interactable,
          actions: info.actions,
          prompts: info.prompts,
        };
      }
    }

    let nearestPrecinct = null;
    if (nearestCampus && nearestHospital) {
      nearestPrecinct =
        nearestCampus.distanceMeters <= nearestHospital.distanceMeters
          ? nearestCampus
          : nearestHospital;
    } else {
      nearestPrecinct = nearestCampus ?? nearestHospital;
    }

    return {
      ok: true,
      mountedIds: getMountedPrecinctIds(),
      mountedCount: mounted.size,
      nearestPrecinct,
      nearestCampus,
      nearestHospital,
      prompts: nearestPrecinct ? nearestPrecinct.prompts : [],
    };
  }

  function shootBasketball(params) {
    if (params && typeof params === 'object' && Array.isArray(params.shots)) {
      return settleBasketballSession(params);
    }
    return evaluateBasketballShot(params);
  }

  function runTrack400m(params) {
    return evaluateTrack400mRun(params);
  }

  function quoteHospitalSupply(params) {
    return quoteHospitalSupplyPurchase(params);
  }

  function triggerHospitalExperience(params) {
    return triggerHospitalFreeExperience(params);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const id of Array.from(mounted.keys())) {
      unmountPrecinct(id);
    }
  }

  return {
    update,
    shootBasketball,
    runTrack400m,
    quoteHospitalSupply,
    triggerHospitalExperience,
    getMountedPrecinctIds,
    dispose,
    get disposed() {
      return disposed;
    },
  };
}
