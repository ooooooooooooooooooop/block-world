import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorld } from '../src/world.mjs';
import { createSourceModelKit } from '../src/source-model-sites.mjs';
import { VENUES } from '../src/venue-registry.mjs';
import { createActivityCoordinator } from '../src/activity-coordinator.mjs';
import { commitFoodOrder, commitNightMarketPickup, openEconomyStore } from '../src/economy-store.mjs';
import { createEconomyState, ECONOMY_CODES } from '../src/economy-core.mjs';
import { NIGHT_MARKET_STALL } from '../src/night-market.mjs';
import { quoteFishMarketV2 } from '../src/fish-market.mjs';
import { createRiverPlay } from '../src/river-play.mjs';
import { fishingMeterState, streetPlayControls } from '../src/game-hud.mjs';
import streetLife from '../data/street-life.json' with { type: 'json' };
import { indexedDBFixture } from './delivery-ledger.test.mjs';

test('createWorld enters explicitly, moves inside, serves locally and safely disposes the separate scene', async t => {
  t.mock.method(performance, 'now', () => now);
  let now = 1000;
  const oldDocument = globalThis.document;
  const drawing = new Proxy({}, { get: (_, key) => key === 'measureText' ? () => ({width: 20})
    : () => ({ addColorStop() {} }) });
  globalThis.document = { createElement: () => ({ getContext: () => drawing }) };
  t.after(() => { globalThis.document = oldDocument; });
  const venue = VENUES.find(item => item.id === 'pozi-noodles');
  const start = venue.outdoorReturnPoints[0];
  const chunkSize = 128;
  const ix = Math.floor(start.x / chunkSize), iz = Math.floor(start.z / chunkSize);
  const key = `${ix}_${iz}`;
  const terrain = { size: chunkSize, resolution: 17, heights: Array(289).fill(10) };
  const manifest = { schemaVersion: 1, chunkSize, start, chunks: { [key]: { key, ix, iz, terrain } } };
  const canvas = { style: {}, width: 800, height: 600,
    ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 } } };
  let drawn;
  const rendererFactory = () => ({
    shadowMap: {}, xr: { enabled: false }, capabilities: { getMaxAnisotropy: () => 1 },
    state: { buffers: { depth: { getReversed: () => false } } },
    getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    getClearColor: color => color.setHex(0), render: (scene, camera) => { drawn = { scene, camera }; },
    setRenderTarget() {}, clearDepth() {}, setPixelRatio() {}, setSize() {}, dispose() {},
  });
  const sourceModelFactory = options => createSourceModelKit({ ...options, loadModels: async () => ({
    catalog: { models: [], sites: [] }, dispose() {},
  }) });
  const world = await createWorld({ canvas, manifest, rendererFactory, sourceModelFactory,
    visualDetails: { renderPages: true } });
  t.after(world.dispose);
  world.update(.1, {});
  world.render();
  const outside = drawn;
  const outdoorPose = world.getTravelState();
  assert.equal(world.getVenueInteraction()?.venue.id, venue.id);
  assert.equal(streetPlayControls({ venue: world.getVenueInteraction() }).buttons.some(b=>b.action==='venue-enter'), false);
  assert.equal(outside.scene.getObjectByName(venue.id), undefined);
  assert.equal(world.enterVenue('venue:wrong-shop'), false);
  assert.equal(world.enterVenue(venue.portalId), true);
  world.render();
  const indoor = drawn;
  assert.notEqual(indoor.scene, outside.scene);
  assert.notEqual(indoor.camera, outside.camera);
  const meshes = new Set(), materials = new Set();
  indoor.scene.traverse(node => {
    assert.ok(!node.isPointLight);
    assert.equal(node.userData.renderDomain, 'mutable-slot');
    if (node.isMesh) {
      meshes.add(node.geometry);
      materials.add(node.material);
    }
  });
  let released = 0;
  for (const resource of [...meshes, ...materials]) resource.addEventListener('dispose', () => released++);
  const station = venue.stations[0];
  assert.equal(world.issueVenueServiceToken(station.id), null);
  assert.equal(await world.quickTravelTo({id:'irrelevant'}).then(result=>result.reason), 'activity_busy');
  assert.deepEqual(world.canMountVehicle(),{accepted:false,reason:'activity_busy'});
  assert.equal(world.requestBikeToggle().accepted, false);
  function walk(input, steps) {
    for (let i = 0; i < steps; i++) world.update(.1, input);
  }
  walk({ right: -1 }, 5);
  walk({ forward: 1 }, Math.round((venue.interior.entrance.z-station.position.z)/.26));
  assert.equal(world.getVenueInteraction().station.id, station.id);
  const token = world.issueVenueServiceToken(station.id);
  assert.equal(token.venueId, venue.id);
  assert.equal(world.issueVenueServiceToken('pickup'), null);
  world.update(.1);
  world.update(.1);
  const arm = indoor.scene.getObjectByName('clerk-arm').parent;
  assert.ok(arm.rotation.x < 0, 'the clerk responds to a service request');
  assert.equal(world.exitVenue(), false, 'the exit requires approaching the door');
  walk({ forward: 1 }, 20);
  const stopped = world.getVenueInteraction().position;
  walk({ forward: 1 }, 4);
  assert.deepEqual(world.getVenueInteraction().position, stopped);
  assert.equal(world.getTravelState().x, outdoorPose.x);
  assert.equal(world.getTravelState().z, outdoorPose.z);
  // Entry faces the counter, so strafing right also moves away from the door.
  // Stop inside manual interaction range but outside the automatic threshold.
  walk({ forward: -1 }, 24);
  walk({ right: 1 }, 5);
  assert.ok(world.getVenueInteraction().atExit);
  now += 600;
  assert.equal(world.exitVenue(), true);
  assert.equal(world.getVenueInteraction().autoPortalReason, 'cooldown');
  assert.equal(world.getVenueInteraction().autoPortalEligible, false);
  assert.equal(streetPlayControls({ venue: world.getVenueInteraction() }).buttons.some(b => b.action === 'venue-enter'), false);
  assert.equal(indoor.scene.children.length, 0);
  assert.equal(released, meshes.size + materials.size);
  world.render();
  assert.equal(drawn.scene, outside.scene);
  assert.equal(world.getTravelState().y, outdoorPose.y);
  now += 600;
  assert.equal(world.enterVenue(venue.portalId), true);
  world.render();
  const second = drawn.scene;
  assert.notEqual(second, indoor.scene);
  world.dispose();
  assert.equal(second.children.length, 0);
  assert.equal(world.getVenueInteraction(), null);
});

test('night market uses one durable debit and ticket, validates location on order and pickup, and eats once', async t => {
  const {indexedDB,committed}=indexedDBFixture({ legacy: {...createEconomyState(),balance:100} });
  const store=openEconomyStore({indexedDB});
  t.after(store.close);
  let position={x:NIGHT_MARKET_STALL.x+NIGHT_MARKET_STALL.radiusMeters+1,z:NIGHT_MARKET_STALL.z};
  const playerPosition=()=>position;
  const order={itemId:'spicy-crayfish',portionId:'half-jin',flavorId:'braised',hour:20};
  const input={operationId:'snack-1',kind:'night-market',order,playerPosition};
  assert.equal((await commitFoodOrder(store,input)).code,'OUT_OF_SHOP_RANGE');
  assert.equal(committed().balance,100);
  position=NIGHT_MARKET_STALL;
  const [first, retry]=await Promise.all([commitFoodOrder(store,input),commitFoodOrder(store,input)]);
  assert.equal(first.ticket.status,'pending');
  assert.equal(first.ticket.order.shellCount,8);
  assert.equal(retry.replayed,true);
  assert.equal(committed().balance,52);
  assert.equal(committed().ledger.filter(row=>row.kind==='night-market').length,1);
  store.close();
  const reopened=openEconomyStore({indexedDB});
  t.after(reopened.close);
  assert.equal((await reopened.snapshot()).snapshot.nightMarketTickets[first.ticket.id].status,'pending');
  const pickup={operationId:input.operationId,action:'pickup',playerPosition};
  position=null;
  assert.equal((await commitNightMarketPickup(reopened,pickup)).code,'OUT_OF_SHOP_RANGE');
  position=NIGHT_MARKET_STALL;
  assert.equal((await commitNightMarketPickup(reopened,{...pickup,handsFull:()=>true})).code,'HANDS_FULL');
  assert.equal((await commitNightMarketPickup(reopened,pickup)).ticket.status,'picked_up');
  const eaten=await commitNightMarketPickup(reopened,{...pickup,action:'eat'});
  assert.equal(eaten.ticket.status,'eaten');
  assert.equal(eaten.effects[0].type,'night-market-food');
  assert.equal((await commitNightMarketPickup(reopened,{...pickup,action:'eat'})).effects.length,0);
  assert.equal(committed().balance,52);
});

test('v2 bite carries a 300 ms visual warning, with travel and boarding blocked during the fight', async t => {
  const spot=streetLife.spots.find(item=>item.interactionKind==='river-fishing');
  const river=createRiverPlay({seed:0,ruleVersion:2,clockHour:18});
  const activity=createActivityCoordinator();
  assert.ok(activity.enter('fishing').ok);
  river.enter(spot);
  river.act('cast');
  while(['casting','waiting'].includes(river.getState().phase))river.update(.1);
  river.act('hook');
  let warned=0;
  for(let i=0;i<100;i++){
    const state=river.getState(),meter=fishingMeterState(state);
    if(meter.surgeWarning){
      warned++;
      assert.match(streetPlayControls({spot,river:state}).line,/⚠/);
      assert.equal(meter.showTension,true);
      assert.equal(meter.showStamina,true);
    }
    river.act(state.rod.tension<.54?'reel-start':'reel-stop');
    river.update(.01);
  }
  assert.equal(warned,30);
  for(const action of ['quick_travel','shortcut','board','switch_network'])assert.equal(activity.guardAction(action).ok,false);
  for(const mode of ['driving','passenger','carpool','indoor'])assert.equal(activity.enter(mode).ok,false);
  assert.ok(activity.exit('fishing').ok);
  assert.ok(activity.enter('indoor').ok);
  assert.equal(activity.guardAction('board').ok,false);

  const {indexedDB,committed}=indexedDBFixture();
  const store=openEconomyStore({indexedDB});
  t.after(store.close);
  const fish={catchId:'v2-fish',speciesId:'black-carp',weightG:3650,lengthCm:68};
  assert.ok((await store.beginFishingCast({castId:fish.catchId,ruleVersion:2})).ok);
  assert.ok((await store.keepCatch(fish)).ok);
  const price=quoteFishMarketV2(fish);
  const sold=await store.sellCatch({catchId:fish.catchId,expectedUnitPrice:price});
  assert.equal(sold.effects[0].amount,price);
  assert.equal((await store.sellCatch({catchId:fish.catchId})).code,ECONOMY_CODES.DUPLICATE_SETTLEMENT);
  assert.equal(committed().balance,price);
});
