import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_NEUTRAL_PLACE,
  NEAR_PLACE_MAX_DISTANCE_M,
  resolvePhotoCaptionContext,
} from '../src/photo-caption-context.mjs';
import { createAlbumController } from '../src/app-album.mjs';
import { evaluatePhotoShot } from '../src/photo-scoring.mjs';
import { stampReceipts } from '../src/photo-album.mjs';
import { PHOTO_LOOKOUTS } from '../src/city-experience.mjs';
import { createJourney } from '../src/journey.mjs';

const DUFU_SUBJECT = {
  objectId: 'osm:way/dufu-pavilion',
  name: '杜甫江阁',
  poiIds: ['poi-dufu-pavilion'],
  visibleSamples: 2,
  area: 0.08,
  centrality: 0.62,
};

const IFS_T1_FAR_SUBJECT = {
  objectId: 'osm:way/ifs-t1',
  name: '长沙国金中心 T1',
  poiIds: ['poi-ifs-t1'],
  visibleSamples: 3,
  area: 0.16,
  centrality: 0.88,
};

test('杜甫江阁现场合影（有空间绑定且远景国金中心 T1 入镜）优先归属杜甫江阁并保留远景主体', () => {
  const ctx = resolvePhotoCaptionContext({
    captured: {
      photoView: 'group-photo',
      companionId: 'npc-poet',
      placeBinding: {
        objectId: 'osm:way/dufu-pavilion',
        name: '杜甫江阁',
        poiIds: ['poi-dufu-pavilion'],
        source: { snapshot: 'src/heritage-sites.mjs' },
      },
      visibleSubjects: [IFS_T1_FAR_SUBJECT, DUFU_SUBJECT],
    },
    state: {
      nearestPoi: { id: 'poi-dufu-pavilion', name: '杜甫江阁', distance: 8 },
    },
  });

  assert.equal(ctx.place, '杜甫江阁');
  assert.equal(ctx.placeSource, 'place-binding');
  assert.equal(ctx.poiId, 'poi-dufu-pavilion');
  assert.equal(ctx.chroniclePoiId, 'poi-dufu-pavilion');
  assert.equal(ctx.visibleSubjects[0].name, '杜甫江阁');
  assert.equal(ctx.visibleSubjects[1].name, '长沙国金中心 T1');
  assert.deepEqual(ctx.backgroundSubjects.map(s => s.name), ['长沙国金中心 T1']);

  const shot = evaluatePhotoShot({
    placeBinding: { objectId: 'osm:way/dufu-pavilion' },
    visibleSubjects: ctx.visibleSubjects,
    time: 'sunset',
    weather: 'clear',
  });
  assert.match(shot.dedupeKey, /dufu-pavilion/);
  assert.doesNotMatch(shot.dedupeKey, /ifs-t1/);
});

test('杜甫江阁近场自拍合影（无 placeBinding 且仅远景国金中心入镜）仍归属杜甫江阁而不被抢占', () => {
  const ctx = resolvePhotoCaptionContext({
    captured: {
      photoView: 'selfie',
      companionId: 'npc-friend',
      placeBinding: null,
      visibleSubjects: [IFS_T1_FAR_SUBJECT],
    },
    state: {
      nearestPoi: { id: 'poi-dufu-pavilion', name: '杜甫江阁', distance: 24 },
    },
  });

  assert.equal(ctx.place, '杜甫江阁');
  assert.equal(ctx.placeSource, 'near-place');
  assert.equal(ctx.poiId, null);
  assert.equal(ctx.chroniclePoiId, 'poi-dufu-pavilion');
  assert.equal(ctx.primarySubject, null);
  assert.deepEqual(ctx.visibleSubjects.map(s => s.name), ['长沙国金中心 T1']);
  assert.deepEqual(ctx.backgroundSubjects.map(s => s.name), ['长沙国金中心 T1']);
});

test('明确转身拍国金中心时采用国金中心为主标与纪事关联，并保留近场来源记录', () => {
  const streetShot = resolvePhotoCaptionContext({
    captured: {
      photoView: 'first',
      companionId: null,
      placeBinding: null,
      visibleSubjects: [IFS_T1_FAR_SUBJECT],
    },
    state: {
      nearestPoi: { id: 'poi-other', name: '湘江中路某处', distance: 180 },
    },
  });
  assert.equal(streetShot.place, '长沙国金中心 T1');
  assert.equal(streetShot.placeSource, 'visible-subject');
  assert.equal(streetShot.chroniclePoiId, 'poi-ifs-t1');
  assert.equal(streetShot.visibleSubjects[0].name, '长沙国金中心 T1');

  const turnAroundNearDufu = resolvePhotoCaptionContext({
    captured: {
      photoView: 'first',
      companionId: null,
      placeBinding: null,
      visibleSubjects: [IFS_T1_FAR_SUBJECT],
    },
    state: {
      nearestPoi: { id: 'poi-dufu-pavilion', name: '杜甫江阁', distance: 45 },
    },
  });
  assert.equal(turnAroundNearDufu.place, '长沙国金中心 T1');
  assert.equal(turnAroundNearDufu.placeSource, 'visible-subject');
  assert.equal(turnAroundNearDufu.chroniclePoiId, 'poi-ifs-t1');
  assert.equal(turnAroundNearDufu.sources.nearPlace?.name, '杜甫江阁');
});

test('普通街道远景（无现场绑定且远楼仅边缘微弱入镜）不误认远楼为拍摄地点，给出中性描述', () => {
  const ctx = resolvePhotoCaptionContext({
    captured: {
      photoView: 'first',
      placeBinding: null,
      visibleSubjects: [
        {
          objectId: 'osm:way/ifs-t1',
          name: '长沙国金中心 T1',
          poiIds: ['poi-ifs-t1'],
          visibleSamples: 1,
          area: 0.012,
          centrality: 0.22,
        },
      ],
    },
    state: {
      nearestPoi: { id: 'poi-ifs-t1', name: '长沙国金中心 T1', distance: 280 },
    },
  });

  assert.equal(ctx.place, DEFAULT_NEUTRAL_PLACE);
  assert.equal(ctx.placeSource, 'neutral');
  assert.equal(ctx.poiId, null);
  assert.equal(ctx.chroniclePoiId, null);
  assert.equal(ctx.visibleSubjects.length, 1);
  assert.equal(ctx.backgroundSubjects[0].name, '长沙国金中心 T1');
});

test('无现场绑定且无可见主体时取消 500 米固定半径无差别归属，超出近场阈值回退中性描述', () => {
  const beyondNear = resolvePhotoCaptionContext({
    captured: { placeBinding: null, visibleSubjects: [] },
    state: {
      nearestPoi: {
        id: 'poi-ifs-t1',
        name: '长沙国金中心 T1',
        distance: NEAR_PLACE_MAX_DISTANCE_M + 120,
      },
    },
  });
  assert.equal(beyondNear.place, DEFAULT_NEUTRAL_PLACE);
  assert.equal(beyondNear.placeSource, 'neutral');
  assert.equal(beyondNear.poiId, null);
  assert.equal(beyondNear.chroniclePoiId, null);
});

test('多 POI 同画面：观察点归属提升主标且不丢失任何主体，双塔盖章零回归', () => {
  const bridge = {
    objectId: 'osm:way/xiangjiang-bridge',
    name: '橘子洲大桥',
    poiIds: ['poi-bridge'],
    visibleSamples: 2,
    area: 0.06,
    centrality: 0.45,
  };
  const atObservation = resolvePhotoCaptionContext({
    captured: {
      photoView: 'third',
      placeBinding: {
        objectId: 'osm:way/dufu-pavilion',
        name: '杜甫江阁',
        poiIds: ['poi-dufu-pavilion'],
        role: 'observation',
        anchorId: 'dufu:observation',
      },
      visibleSubjects: [IFS_T1_FAR_SUBJECT, bridge, DUFU_SUBJECT],
    },
    state: {},
  });

  assert.equal(atObservation.place, '杜甫江阁');
  assert.equal(atObservation.placeSource, 'observation');
  assert.equal(atObservation.sources.observationBinding?.name, '杜甫江阁');
  assert.equal(atObservation.sources.placeBinding, null);
  assert.deepEqual(
    atObservation.visibleSubjects.map(s => s.name),
    ['杜甫江阁', '长沙国金中心 T1', '橘子洲大桥'],
  );

  const pairGoal = PHOTO_LOOKOUTS.find(goal => goal.id === 'photo:ifs-pair');
  const pairSubjects = pairGoal.objectIds.map((objectId, index) => ({
    objectId,
    name: index === 0 ? '长沙国金中心 T1' : '长沙国金中心 T2',
    poiIds: ['poi-ifs-t1'],
    visibleSamples: 3,
    area: 0.14,
    centrality: 0.8,
  }));
  const multiLandmark = resolvePhotoCaptionContext({
    captured: { photoView: 'first', placeBinding: null, visibleSubjects: pairSubjects },
    state: {},
  });
  assert.equal(multiLandmark.visibleSubjects.length, 2);
  const receipts = stampReceipts({
    id: 'ifs-pair-shot',
    blob: new Blob(['png'], { type: 'image/png' }),
    visibleSubjects: multiLandmark.visibleSubjects,
  });
  assert.deepEqual(receipts, [{ id: pairGoal.id, photoId: 'ifs-pair-shot' }]);
});

test('app-album 接入：预览、保存、相册重开的地点名称与纪事关联完全一致', async t => {
  const controls = new Map();
  const makeNode = () => ({
    hidden: false,
    disabled: false,
    checked: false,
    value: '16:9',
    textContent: '',
    innerHTML: '',
    options: [],
    children: [],
    setAttribute() {},
    removeAttribute() {},
    replaceChildren(...items) { this.children = items; },
    append(...items) { this.children.push(...items); },
    querySelector(selector) { return this[selector] ??= makeNode(); },
  });
  const $ = id => {
    if (!controls.has(id)) {
      const node = makeNode();
      if (id === 'photo-filter') node.value = 'none';
      if (id === 'photo-npcs') node.checked = true;
      if (id === 'photo-countdown') node.checked = false;
      controls.set(id, node);
    }
    return controls.get(id);
  };

  const stores = { photos: new Map(), photoStamps: new Map() };
  const db = {
    transaction() {
      const queue = [];
      const req = read => {
        const result = {};
        queue.push(() => { result.result = read(); result.onsuccess?.(); });
        return result;
      };
      const tx = {
        objectStore(name) {
          const store = stores[name];
          return {
            get: id => req(() => store.get(id)),
            getAll: () => req(() => [...store.values()]),
            count: () => req(() => store.size),
            add: item => store.set(item.id, item),
          };
        },
      };
      setImmediate(() => {
        for (const run of queue) run();
        tx.oncomplete();
      });
      return tx;
    },
  };

  const oldUrl = globalThis.URL;
  const oldOption = Object.getOwnPropertyDescriptor(globalThis, 'Option');
  const oldDoc = globalThis.document;
  globalThis.URL = class extends oldUrl {
    static createObjectURL() { return 'blob:test-photo'; }
    static revokeObjectURL() {}
  };
  globalThis.Option = function (label, value) { this.label = label; this.value = value; };
  globalThis.document = { activeElement: null, createElement: makeNode };
  t.after(() => {
    globalThis.URL = oldUrl;
    globalThis.document = oldDoc;
    if (oldOption) Object.defineProperty(globalThis, 'Option', oldOption);
    else delete globalThis.Option;
  });

  const capturedBlob = new Blob(['png-bytes'], { type: 'image/png' });
  const captureEvidence = {
    capturedAt: '2026-12-27T08:00:00.000Z',
    time: 'sunset',
    weather: 'clear',
    filter: 'none',
    photoView: 'group-photo',
    companionId: 'npc-poet',
    yaw: 0,
    pitch: 0,
    fov: 60,
    visiblePeople: [{ id: 'player', name: '我', visibleSamples: 3, faceVisible: true }],
    placeBinding: null,
    visibleSubjects: [IFS_T1_FAR_SUBJECT, DUFU_SUBJECT],
  };

  const ui = {
    $,
    db,
    session: { photography: true, panel: null },
    captureRequest: 0,
    encodingRequest: null,
    panelRevision: 0,
    photoPageHidden: false,
    journey: createJourney(),
    poiChronicles: {
      byId: {
        'poi-dufu-pavilion': {
          id: 'poi-dufu-pavilion',
          name: '杜甫江阁',
          dayVignette: '白日湘江风轻。',
          sunsetVignette: '落日洒在湘江岸畔。',
          nightVignette: '江阁灯火映江面。',
          deepEssay: '杜甫江阁临江而立。',
          albumCaptions: {
            firstVisit: '江风吹过杜甫江阁飞檐。',
            goldenHour: '落日洒在杜甫江阁飞檐与湘江岸畔。',
            nightShot: '夜色里的杜甫江阁灯火通明。',
          },
        },
        'poi-ifs-t1': {
          id: 'poi-ifs-t1',
          name: '长沙国金中心 T1',
          dayVignette: '国金中心玻璃幕墙映出蓝天。',
          sunsetVignette: '暮色勾勒国金双塔。',
          nightVignette: '国金双塔点亮五一商圈。',
          deepEssay: '长沙国金中心地标。',
          albumCaptions: {
            firstVisit: '国金双塔高耸入云。',
            goldenHour: '夕阳下的国金双塔。',
            nightShot: '夜幕下的国金双塔。',
          },
        },
      },
    },
    photoScores: new Map(),
    pendingPhotoSaves: new Set(),
    savedPhotoIds: new Set(),
    postcardScopes: ['preview', 'album'],
    postcardPreviews: new Map(),
    albumCards: new Map(),
    albumUrls: [],
    selectedPhotos: new Set(),
    albumDimensions: ['type', 'time', 'weather', 'filter'],
    postcardExport: { pending: false },
    manualTimeOrWeatherSwitch: false,
    escapeHtml: s => String(s),
    showPanel(panel) { ui.session.panel = panel; },
    refreshCompletionCard() {},
    updatePassport() {},
    saveProgress() {},
    toast() {},
    hud: { update() {} },
    dbAction: async (_mode, fn) => fn({ getAll: () => [...stores.photos.values()] }),
    world: {
      getState: () => ({
        x: 100,
        y: 12,
        z: 200,
        nearestPoi: { id: 'poi-dufu-pavilion', name: '杜甫江阁', distance: 18 },
      }),
      capture: async () => capturedBlob,
      getLastCapture: () => captureEvidence,
    },
  };

  const album = createAlbumController(ui);
  await album.takePhoto();

  assert.equal(ui.previewMeta.place, '杜甫江阁');
  assert.equal(ui.previewMeta.chroniclePoiId, 'poi-dufu-pavilion');
  assert.equal(ui.previewMeta.visibleSubjects[0].name, '杜甫江阁');
  assert.match($('photo-caption').textContent, /^杜甫江阁/);
  assert.match($('photo-chronicle-caption').textContent, /杜甫江阁|湘江/);

  await album.savePhoto();
  const saved = stores.photos.get(ui.previewMeta.id);
  assert.ok(saved);
  assert.equal(saved.place, '杜甫江阁');
  assert.equal(saved.chroniclePoiId, 'poi-dufu-pavilion');

  album.openAlbumPhoto(saved);
  assert.equal($('album-photo-title').textContent, '杜甫江阁');
  assert.equal($('album-photo-caption').textContent, $('photo-chronicle-caption').textContent);
});
