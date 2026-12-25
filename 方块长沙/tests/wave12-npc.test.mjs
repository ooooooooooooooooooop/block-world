import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createCitizenState,
  citizenActivity,
  citizenBehavior,
  advanceCitizenActivity,
  citizenSpeed,
  companionPace,
  holdCitizenActivity,
  releaseCitizenActivity,
  scenicHeading,
} from '../src/citizen-state.mjs';
import { createWorldNpc, notifyBikeBell } from '../src/world-npc.mjs';
import {
  VENUE_ACTIVITY_DEFAULTS,
  detectVenueOpportunity,
  isNearVenueEntrance,
  isVenueActivityActive,
  resolveNpcVenuePose,
  updateNpcVenueActivity,
} from '../src/npc-venue-activities.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function makeHarness({
  entriesMap = new Map(),
  weather = 'clear',
  shelterKind = 'outdoor',
  streetPresence = true,
  walkStep: walkStepOverride = null,
  sweepActors: sweepActorsOverride = null,
  advanceCitizenActivity: advanceCitizenActivityOverride = null,
} = {}) {
  const bodies = [];
  const bodySlots = [];
  const npcs = [];
  const player = { x: 20, y: 0, z: 20, groundY: 0, yaw: 0 };
  const mobility = { heading: 0, parked: null };
  const npcWidthTasks = new Set();
  const npcState = {
    moveVelocity: { x: 0, z: 0 },
    spatialRevision: 1,
    weather,
    timeMode: 'day',
    photoOptions: { pose: 'auto', view: 'third', hideNpcs: false },
    clockSample: null,
    facadeGlowCurrent: 0,
    peopleDirty: false,
    photoMode: false,
    activeConversation: null,
    renderOriginX: 0,
    renderOriginZ: 0,
    captureHidesNpcs: false,
    corridorRevision: 1,
    presentationQuality: 'medium',
  };

  const camera = {
    position: { x: 20, y: 1.6, z: 20 },
    getWorldDirection(out) {
      out.x = 0;
      out.y = 0;
      out.z = -1;
      return out;
    },
  };

  function makeNpc(id, { x = 0, y = 0, z = 0, road = null, namedNpc = false, pathWidth = 4 } = {}) {
    const citizen = createCitizenState(id);
    const poseCalls = [];
    const npc = {
      id,
      name: citizen.profile.name,
      namedNpc,
      citizen,
      road: road ?? { id: 'road-1', width: pathWidth, bridge: false, tunnel: false },
      path: [{ x: x - 30, y, z }, { x: x + 30, y, z }],
      pathFrames: [{ tx: 1, tz: 0, nx: 0, nz: 1 }],
      pathWidth,
      minLane: -1.5,
      maxLane: 1.5,
      laneOffset: 0,
      currentLane: 0,
      pathDistance: 30,
      direction: 1,
      speed: citizen.profile.speed,
      gaitPhase: 0,
      velocity: { x: 0, z: 0 },
      locomotion: 'idle',
      behavior: 'walk',
      root: {
        position: {
          x,
          y,
          z,
          set(nx, ny, nz) {
            this.x = nx;
            this.y = ny;
            this.z = nz;
          },
        },
        rotation: { y: 0 },
        visible: true,
        userData: {},
      },
      poseCalls,
      pose(args) {
        poseCalls.push({ ...args, streetToyPose: this.root.userData.streetToyPose ?? null, streetToyHand: Boolean(this.root.userData.streetToyHand) });
      },
      advanceGait(moved) {
        return moved * 2.2;
      },
    };
    npcs.push(npc);
    return npc;
  }

  const worldNpc = createWorldNpc({
    bodySlots,
    bodies,
    npcs,
    player,
    npcId: (n) => n.id,
    riding: () => false,
    BIKE_BODY: { radius: 0.5, height: 1.7 },
    ACTOR_BODY: { radius: 0.35, height: 1.7, gap: 0.1 },
    bikeBodyPoints: () => [],
    mobility,
    keyAt: () => '0_0',
    citizenScenery: () => ({ region: 'street', target: null }),
    entries: entriesMap,
    findEntry: () => entriesMap.values().next().value ?? null,
    streetPresence,
    isHistoricAlley: () => false,
    roadStation: (pathPts, _frames, dist) => {
      const a = pathPts[0], b = pathPts[1];
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      const t = Math.max(0, Math.min(1, dist / len));
      const tx = (b.x - a.x) / len, tz = (b.z - a.z) / len;
      return { x: a.x + (b.x - a.x) * t, y: a.y, z: a.z + (b.z - a.z) * t, tx, tz, nx: -tz, nz: tx };
    },
    authoredSurface: () => null,
    rainShelter: () => shelterKind,
    citizenActivity,
    citizenBehavior,
    npcGlowThreshold: 0.5,
    camera,
    npcCameraDirection: { x: 0, y: 0, z: -1 },
    nearViewCone: () => false,
    standingSupport: () => ({ id: 'ground' }),
    visualDetails: { distantNpcLod: false, reducedMotion: false },
    dampAngle: (current, target, dt, rate) => {
      const diff = Math.atan2(Math.sin(target - current), Math.cos(target - current));
      return current + diff * (1 - Math.exp(-rate * dt));
    },
    advanceCitizenActivity: advanceCitizenActivityOverride ?? advanceCitizenActivity,
    corridorFor: () => null,
    companionPace,
    citizenSpeed,
    clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
    enqueueNpcWidth: false,
    pedestrianLane: ({ preferredLane }) => preferredLane,
    walkStep: walkStepOverride ?? ((_old, next) => ({ y: 0, blocked: false, support: { id: 'ground' }, x: next.x, z: next.z })),
    sweepActors: sweepActorsOverride ?? (() => false),
    acceptedActorSupport: () => true,
    bodyHeading: (dx, dz) => Math.atan2(-dx, -dz),
    scenicHeading,
    npcWidthTasks,
    npcState,
    queryNpcBodies: null,
  });

  return { worldNpc, npcs, entriesMap, npcState, mobility, player, makeNpc };
}

function makeWaterEntry(key = '0_0') {
  return {
    key,
    water: [{
      id: 'xiangjiang-west',
      sourceKey: 'relation/xiangjiang',
      polygon: [[-40, -18], [40, -18], [40, -4], [-40, -4]],
      holes: [],
      surface: { mode: 'level', level: 0 },
    }],
    furniture: [],
    buildings: [],
    streetLifeStools: [],
    walkConnections: [],
  };
}

function makeStallEntry(key = '0_0') {
  return {
    key,
    water: [],
    furniture: [{
      id: 'taiping-tofu',
      kind: 'street-life',
      x: 0,
      z: -2.2,
      minY: -0.2,
      maxY: 2.5,
      halfAlong: 1.14,
      halfAcross: 0.48,
      alongX: 1,
      alongZ: 0,
    }],
    buildings: [],
    streetLifeStools: [
      { id: 'taiping-tofu-stool-0', spotId: 'taiping-tofu', x: 1.2, y: 0, z: -1.4, yaw: 0 },
    ],
    walkConnections: [],
  };
}

function findTriggeringNpcId(entriesMap, desiredKind, position = { x: 0, y: 0, z: 0 }) {
  for (let i = 0; i < 120; i++) {
    const id = `0_0:probe:${i}`;
    const { worldNpc, makeNpc } = makeHarness({ entriesMap });
    const npc = makeNpc(id, position);
    worldNpc.updateNpcs(0.1, false, 1, true);
    if (npc.venueActivity?.kind === desiredKind && isVenueActivityActive(npc.venueActivity)) {
      return id;
    }
  }
  throw new Error(`No deterministic NPC triggered ${desiredKind}`);
}

test('无场所依据时完全退回现有行走与观察行为，不启动场所活动', () => {
  const emptyEntry = { key: '0_0', water: [], furniture: [], buildings: [], streetLifeStools: [], walkConnections: [] };
  const entriesMap = new Map([['0_0', emptyEntry]]);
  const { worldNpc, makeNpc } = makeHarness({ entriesMap });
  const npc = makeNpc('0_0:road:0', { x: 0, y: 0, z: 0 });
  const startX = npc.root.position.x;

  for (let step = 1; step <= 25; step++) {
    worldNpc.updateNpcs(0.1, false, step, true);
  }

  assert.equal(isVenueActivityActive(npc.venueActivity), false);
  assert.equal(npc.root.userData.venueActivity ?? null, null);
  assert.notEqual(npc.root.position.x, startX, '无场所依据时 NPC 应保持正常行走');
  assert.ok(['walk', 'look', 'photo'].includes(npc.behavior));
});

test('禁止阻挡入口、高架桥不触发临水垂钓、窄通道不原地停留', () => {
  const waterEntry = makeWaterEntry('0_0');
  waterEntry.walkConnections = [{
    id: 'gate-approach',
    anchorRole: 'entrance',
    kind: 'public-approach',
    points: [{ x: 0, y: 0, z: 0.5 }, { x: 0, y: 0, z: 3.5 }],
  }];
  assert.equal(isNearVenueEntrance({ x: 0, y: 0, z: 0 }, [waterEntry]), true);
  assert.equal(detectVenueOpportunity({ position: { x: 0, y: 0, z: 0 }, entries: [waterEntry], seed: 7 }), null);

  const bridgeEntry = makeWaterEntry('0_0');
  assert.equal(
    detectVenueOpportunity({
      position: { x: 0, y: 0, z: 0 },
      entries: [bridgeEntry],
      road: { id: 'bridge', bridge: true, tunnel: false },
      seed: 7,
    }),
    null,
    '高架桥上不应触发临水垂钓',
  );
  assert.equal(
    detectVenueOpportunity({
      position: { x: 0, y: 6.5, z: 0 },
      entries: [bridgeEntry],
      seed: 7,
    }),
    null,
    '距水面高差过大时不应触发临水垂钓',
  );
  assert.equal(
    detectVenueOpportunity({
      npc: { pathWidth: 1.2 },
      position: { x: 0, y: 0, z: 0 },
      entries: [bridgeEntry],
      seed: 7,
    }),
    null,
    '窄通道不应原地停留阻挡行人',
  );
});

test('临水垂钓基于真实岸线触发，具备 entering -> active -> exiting -> cooldown 自然起止', () => {
  const entriesMap = new Map([['0_0', makeWaterEntry('0_0')]]);
  const anglerId = findTriggeringNpcId(entriesMap, 'fishing', { x: 0, y: 0, z: 0 });
  const { worldNpc, makeNpc } = makeHarness({ entriesMap });
  const npc = makeNpc(anglerId, { x: 0, y: 0, z: 0 });

  const seenStates = new Set();
  const seenGestures = new Set();
  let sawToyHand = false;

  for (let step = 1; step <= 260; step++) {
    worldNpc.updateNpcs(0.1, false, step, true);
    seenStates.add(npc.venueActivity.state);
    if (npc.root.userData.venueActivity?.gesture) seenGestures.add(npc.root.userData.venueActivity.gesture);
    if (npc.root.userData.streetToyHand) sawToyHand = true;
    if (npc.venueActivity.state === 'cooldown') break;
  }

  assert.ok(seenStates.has('entering'));
  assert.ok(seenStates.has('active'));
  assert.ok(seenStates.has('exiting'));
  assert.ok(seenStates.has('cooldown'));
  assert.equal(sawToyHand, true, '垂钓期间应启用持竿手势');
  assert.ok(seenGestures.has('fishing:hold') || seenGestures.has('fishing:tug'));
  assert.equal(npc.root.userData.streetToyHand, false, '结束后应清理手持姿态');
  assert.equal(npc.root.userData.streetToyPose, null, '结束后应清理微动作姿态');
  assert.equal(npc.root.userData.venueActivity, null);
});

test('摊位招呼与食客停留可基于真实摊位/小凳/餐饮店铺触发，且同摊位限制并发与个体差异', () => {
  const entriesMap = new Map([['0_0', makeStallEntry('0_0')]]);
  const { worldNpc, makeNpc, npcs } = makeHarness({ entriesMap });

  for (let i = 0; i < 16; i++) {
    makeNpc(`0_0:stall-crowd:${i}`, { x: (i % 4) * 0.4 - 0.6, y: 0, z: 0.2 + Math.floor(i / 4) * 0.25 });
  }

  for (let step = 1; step <= 15; step++) {
    worldNpc.updateNpcs(0.1, false, step, true);
  }

  const beckoners = npcs.filter((n) => isVenueActivityActive(n.venueActivity) && n.venueActivity.kind === 'stall_beckon');
  const diners = npcs.filter((n) => isVenueActivityActive(n.venueActivity) && n.venueActivity.kind === 'dining_linger');
  const walkers = npcs.filter((n) => !isVenueActivityActive(n.venueActivity));

  assert.ok(beckoners.length <= VENUE_ACTIVITY_DEFAULTS.stall_beckon.maxOccupants, '同摊位招呼人数不得超过上限');
  assert.ok(diners.length <= VENUE_ACTIVITY_DEFAULTS.dining_linger.maxOccupants, '同摊位食客停留人数不得超过上限');
  assert.ok(beckoners.length + diners.length >= 1, '真实摊位周边应有部分 NPC 展示场所活动');
  assert.ok(walkers.length >= 8, '大多数行人应继续正常通行，禁止全员扎堆停步');

  const activeActors = [...beckoners, ...diners];
  if (activeActors.length >= 2) {
    const uniqueOffsets = new Set(activeActors.map((n) => n.venueActivity.phaseOffset.toFixed(4)));
    assert.ok(uniqueOffsets.size >= 2, '个体相位偏移必须存在差异，禁止同步循环');
  }

  // OSM 餐饮建筑也可触发食客停留
  const shopEntry = {
    key: '1_0',
    water: [],
    furniture: [],
    streetLifeStools: [],
    walkConnections: [],
    buildings: [{
      id: 'b-noodle-1',
      sourceKey: 'way/noodle-1',
      name: '老长沙米粉馆',
      tags: { amenity: 'restaurant' },
      polygon: [[-4, -6], [4, -6], [4, -2], [-4, -2]],
    }],
  };
  const opp = detectVenueOpportunity({
    position: { x: 0, y: 0, z: 0.5 },
    entries: [shopEntry],
    seed: 19,
  });
  assert.equal(opp?.kind, 'dining_linger');
  assert.equal(opp?.sourceKind, 'dining-building');
});

test('铃铛避让立即中断场所活动并清理姿态标记', () => {
  const entriesMap = new Map([['0_0', makeWaterEntry('0_0')]]);
  const anglerId = findTriggeringNpcId(entriesMap, 'fishing', { x: 0, y: 0, z: 0 });
  const { worldNpc, makeNpc, mobility } = makeHarness({ entriesMap });
  const npc = makeNpc(anglerId, { x: 0, y: 0, z: 0 });

  for (let step = 1; step <= 10; step++) worldNpc.updateNpcs(0.1, false, step, true);
  assert.equal(npc.venueActivity.kind, 'fishing');
  assert.equal(isVenueActivityActive(npc.venueActivity), true);

  // 自行车在后方朝向 NPC 位置按铃（heading=0 时前向为 -z，放于 z=3 处朝向 z=0）
  notifyBikeBell(mobility, { x: 0, y: 0, z: 3, heading: 0 }, 8);
  assert.equal(isVenueActivityActive(npc.venueActivity), false, '按铃应立即中断场所活动');
  assert.equal(npc.venueActivity.interruptReason, 'bell');
  assert.ok(npc.bellReaction && npc.bellReaction.remaining > 0);
  assert.equal(npc.root.userData.streetToyHand, false);

  worldNpc.updateNpcs(0.1, false, 11, true);
  assert.equal(npc.root.userData.venueActivity, null);
});

test('对话与拍照中断场所活动，且命名 NPC 不参与环境场所活动', () => {
  const entriesMap = new Map([['0_0', makeWaterEntry('0_0')]]);
  const anglerId = findTriggeringNpcId(entriesMap, 'fishing', { x: 0, y: 0, z: 0 });
  const { worldNpc, makeNpc } = makeHarness({ entriesMap });
  const npc = makeNpc(anglerId, { x: 0, y: 0, z: 0 });
  const named = makeNpc('named:guide', { x: 1, y: 0, z: 0, namedNpc: true });

  for (let step = 1; step <= 10; step++) worldNpc.updateNpcs(0.1, false, step, true);
  assert.equal(npc.venueActivity.kind, 'fishing');
  assert.equal(isVenueActivityActive(named.venueActivity), false, 'namedNpc 不参与环境场所活动');

  holdCitizenActivity(npc.citizen, 'conversation', { kind: 'talk', heading: 1.2 }, npc.root.rotation.y);
  worldNpc.updateNpcs(0.1, false, 11, true);
  assert.equal(isVenueActivityActive(npc.venueActivity), false);
  assert.equal(npc.venueActivity.interruptReason, 'held');
  assert.equal(npc.behavior, 'talk');
  assert.equal(npc.root.userData.streetToyHand, false);

  releaseCitizenActivity(npc.citizen, 'conversation');
  worldNpc.updateNpcs(0.1, false, 12, true);
  assert.equal(npc.venueActivity.state, 'cooldown');
});

test('雨天反应：室外淋雨立即中断场所活动并打伞，遮蔽下食客停留可保留而垂钓仍停止', () => {
  const entriesMap = new Map([['0_0', makeWaterEntry('0_0')]]);
  const anglerId = findTriggeringNpcId(entriesMap, 'fishing', { x: 0, y: 0, z: 0 });
  const { worldNpc, makeNpc, npcState } = makeHarness({ entriesMap, weather: 'clear', shelterKind: 'outdoor' });
  const npc = makeNpc(anglerId, { x: 0, y: 0, z: 0 });

  for (let step = 1; step <= 10; step++) worldNpc.updateNpcs(0.1, false, step, true);
  assert.equal(npc.venueActivity.kind, 'fishing');

  npcState.weather = 'rain';
  worldNpc.updateNpcs(0.1, false, 11, true);
  assert.equal(isVenueActivityActive(npc.venueActivity), false);
  assert.equal(npc.venueActivity.interruptReason, 'rain');
  const lastPose = npc.poseCalls.at(-1);
  assert.equal(lastPose.umbrellaOpen, true, '室外雨天应保留打伞反应');
  assert.equal(npc.root.userData.streetToyHand, false);

  // 有遮蔽（如屋檐/桥下）时食客停留不被室外雨中断
  const stallEntries = new Map([['0_0', makeStallEntry('0_0')]]);
  const dinerId = findTriggeringNpcId(stallEntries, 'dining_linger', { x: 1.4, y: 0, z: -0.6 });
  const sheltered = makeHarness({ entriesMap: stallEntries, weather: 'rain', shelterKind: 'bridge' });
  const diner = sheltered.makeNpc(dinerId, { x: 1.4, y: 0, z: -0.6 });
  for (let step = 1; step <= 8; step++) sheltered.worldNpc.updateNpcs(0.1, false, step, true);
  assert.equal(diner.venueActivity.kind, 'dining_linger');
  assert.equal(isVenueActivityActive(diner.venueActivity), true);
});

test('区块卸载后立即中断依赖该区块的场所活动并退回既有行为', () => {
  const entriesMap = new Map([['0_0', makeWaterEntry('0_0')]]);
  const anglerId = findTriggeringNpcId(entriesMap, 'fishing', { x: 0, y: 0, z: 0 });
  const { worldNpc, makeNpc, npcState } = makeHarness({ entriesMap });
  const npc = makeNpc(anglerId, { x: 0, y: 0, z: 0 });

  for (let step = 1; step <= 10; step++) worldNpc.updateNpcs(0.1, false, step, true);
  assert.equal(npc.venueActivity.kind, 'fishing');
  assert.equal(npc.venueActivity.chunkKey, '0_0');

  // 模拟 detachChunk：删除区块并递增 spatialRevision
  entriesMap.delete('0_0');
  npcState.spatialRevision += 1;
  worldNpc.updateNpcs(0.1, false, 11, true);

  assert.equal(isVenueActivityActive(npc.venueActivity), false);
  assert.equal(npc.venueActivity.interruptReason, 'chunk-unloaded');
  assert.equal(npc.root.userData.venueActivity, null);
  assert.equal(npc.root.userData.streetToyHand, false);
});

test('确定性复现：相同输入与时间步序列产生完全一致的状态机与姿态轨迹', () => {
  function runSimulation() {
    const entriesMap = new Map([['0_0', makeStallEntry('0_0')]]);
    const { worldNpc, makeNpc, npcs } = makeHarness({ entriesMap });
    for (let i = 0; i < 6; i++) {
      makeNpc(`0_0:det:${i}`, { x: i * 0.45 - 1, y: 0, z: 0.3 });
    }
    const snapshots = [];
    for (let step = 1; step <= 120; step++) {
      worldNpc.updateNpcs(0.1, false, step, true);
      if (step % 20 === 0) {
        snapshots.push(npcs.map((n) => ({
          id: n.id,
          state: n.venueActivity?.state ?? 'idle',
          kind: n.venueActivity?.kind ?? null,
          behavior: n.behavior,
          gesture: resolveNpcVenuePose(n)?.gesture ?? null,
          x: Number(n.root.position.x.toFixed(4)),
          yaw: Number(n.root.rotation.y.toFixed(4)),
        })));
      }
    }
    return snapshots;
  }

  const runA = runSimulation();
  const runB = runSimulation();
  assert.deepEqual(runA, runB);
});

test('边界合规守卫：新增模块与 world-npc 严禁新增 PointLight', async () => {
  const [venueSrc, worldNpcSrc] = await Promise.all([
    readFile(path.join(ROOT, 'src/npc-venue-activities.mjs'), 'utf8'),
    readFile(path.join(ROOT, 'src/world-npc.mjs'), 'utf8'),
  ]);
  assert.equal(/PointLight/.test(venueSrc), false, 'src/npc-venue-activities.mjs 不得创建 PointLight');
  assert.equal(/PointLight/.test(worldNpcSrc), false, 'src/world-npc.mjs 不得创建 PointLight');
});

test('窄巷防乒乓①：连续阻塞 2.1s 时进入 waiting/look 停留态，方向未立即高频反转且个体停留时长具确定性差异', () => {
  const emptyEntry = { key: '0_0', water: [], furniture: [], buildings: [], streetLifeStools: [], walkConnections: [] };
  const entriesMap = new Map([['0_0', emptyEntry]]);
  const { worldNpc, makeNpc } = makeHarness({
    entriesMap,
    sweepActors: () => true,
    advanceCitizenActivity: () => {},
  });
  const npcA = makeNpc('0_0:alley:taiping-a', { x: 0, y: 0, z: 0, pathWidth: 2.2 });
  const npcB = makeNpc('0_0:alley:taiping-b', { x: 1, y: 0, z: 0, pathWidth: 2.2 });

  for (let step = 1; step <= 21; step++) {
    worldNpc.updateNpcs(0.1, false, step, true);
  }

  assert.equal(npcA.direction, 1, '连续阻塞 2.1s 时不得直接原地反转方向');
  assert.equal(npcA.locomotion, 'waiting', '连续阻塞 2.1s 时应处于 waiting 状态');
  assert.equal(npcA.blockedWaitState, 'waiting', '达 2s 阻塞阈值后应进入 waiting/look 停留窗口');
  assert.ok(npcA.blockedWaitRemaining > 1.3 && npcA.blockedWaitRemaining <= 3.0, `停留剩余时间应在 1.5s-3.0s 窗口内，实际=${npcA.blockedWaitRemaining}`);
  assert.equal(npcB.direction, 1);
  assert.notEqual(
    Number(npcA.blockedWaitRemaining.toFixed(4)),
    Number(npcB.blockedWaitRemaining.toFixed(4)),
    '不同 NPC 的停留窗口应按哈希确定性微扰，防止整齐划一',
  );
});

test('窄巷防乒乓②：持续阻塞满停留窗口后仅转向一次，且紧接再次阻塞 1.0s 与冷却期内不得二次掉头', () => {
  const emptyEntry = { key: '0_0', water: [], furniture: [], buildings: [], streetLifeStools: [], walkConnections: [] };
  const entriesMap = new Map([['0_0', emptyEntry]]);
  const { worldNpc, makeNpc } = makeHarness({
    entriesMap,
    sweepActors: () => true,
    advanceCitizenActivity: () => {},
  });
  const npc = makeNpc('0_0:alley:pozi-headon', { x: 0, y: 0, z: 0, pathWidth: 2.2 });

  let turnStep = -1;
  let turnCount = 0;
  let lastDir = npc.direction;
  for (let step = 1; step <= 60; step++) {
    worldNpc.updateNpcs(0.1, false, step, true);
    if (npc.direction !== lastDir) {
      turnCount += 1;
      turnStep = step;
      lastDir = npc.direction;
      break;
    }
  }

  assert.equal(turnCount, 1, '持续阻塞超过停留窗口后应执行一次转向');
  assert.ok(turnStep >= 35 && turnStep <= 52, `首次转向应发生在 2s+(1.5s~3.0s) 之间，实际 step=${turnStep}`);
  assert.equal(npc.direction, -1);
  assert.equal(npc.blockedMoveTime, 0, '转向后 blockedMoveTime 应归零');
  assert.ok(npc.turnCooldown > 2.5 && npc.turnCooldown <= 3.0, `转向后应启用 3.0s 掉头冷却，实际=${npc.turnCooldown}`);

  // 紧接再次持续阻塞 1.0s，绝不得二次掉头
  for (let s = 1; s <= 10; s++) {
    worldNpc.updateNpcs(0.1, false, turnStep + s, true);
    assert.equal(npc.direction, -1, `转向后再次阻塞 ${(s * 0.1).toFixed(1)}s 内不得二次掉头`);
  }

  // 即使在冷却期内人为将阻塞与停留推至期满，turnCooldown 未归零前仍不得二次掉头
  npc.blockedMoveTime = 2.0;
  npc.blockedWaitState = 'waiting';
  npc.blockedWaitRemaining = 0.05;
  worldNpc.updateNpcs(0.1, false, turnStep + 11, true);
  assert.equal(npc.direction, -1, 'turnCooldown 冷却期内即使停留期满也不得二次掉头');
  assert.equal(npc.locomotion, 'waiting');
});

test('窄巷防乒乓③：阻塞进入 waiting 后障碍解除，blockedMoveTime 归零并立即恢复正常 walk', () => {
  const emptyEntry = { key: '0_0', water: [], furniture: [], buildings: [], streetLifeStools: [], walkConnections: [] };
  const entriesMap = new Map([['0_0', emptyEntry]]);
  let blocked = true;
  const { worldNpc, makeNpc } = makeHarness({
    entriesMap,
    walkStep: (_old, next) => ({ y: 0, blocked, support: { id: 'ground' }, x: next.x, z: next.z }),
    advanceCitizenActivity: () => {},
  });
  const npc = makeNpc('0_0:alley:clear-resume', { x: 0, y: 0, z: 0, pathWidth: 2.2 });

  for (let step = 1; step <= 22; step++) {
    worldNpc.updateNpcs(0.1, false, step, true);
  }
  assert.equal(npc.direction, 1);
  assert.equal(npc.locomotion, 'waiting');
  assert.equal(npc.blockedWaitState, 'waiting');
  assert.ok(npc.blockedMoveTime >= 2.0);
  const blockedDist = npc.pathDistance;
  const blockedX = npc.root.position.x;

  // 障碍解除
  blocked = false;
  worldNpc.updateNpcs(0.1, false, 23, true);

  assert.equal(npc.blockedMoveTime, 0, '障碍解除后 blockedMoveTime 必须归零');
  assert.equal(npc.blockedWaitState, null, '障碍解除后应退出 waiting 停留态');
  assert.equal(npc.blockedWaitRemaining, 0);
  assert.equal(npc.locomotion, 'walk', '障碍解除后应立即恢复正常 walk');
  assert.ok(npc.pathDistance > blockedDist, '恢复 walk 后应沿路径继续前进');
  assert.ok(npc.root.position.x > blockedX, '恢复 walk 后世界坐标应产生正向位移');
});
