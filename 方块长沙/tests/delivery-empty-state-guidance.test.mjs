import test from 'node:test';
import assert from 'node:assert/strict';
import {createRideHud} from '../src/game-hud.mjs';
import {resolveDeliveryRouteForRun} from '../src/delivery-routes.mjs';
import {setLocaleAsync} from '../src/i18n.mjs';
import {SPAWN_INITIAL_ORIENTATIONS} from '../src/spawn-presets.mjs';

// Verified wuyiStart from spawn-presets, in scene coordinates.
const spawn = {x:-2790, z:93, yaw:SPAWN_INITIAL_ORIENTATIONS.wuyi.yaw};
const route = resolveDeliveryRouteForRun('wuyi-walk-starter');
function fixture(ctx, {phone = true, delivery = {offers:[], locatedRouteId:null}, location = {level:null}} = {}) {
  let click;
  const offers = {addEventListener(type, fn) { if (type === 'click') click = fn; }};
  const status = {};
  const nodes = {'delivery-board': {closest:()=>phone}, 'delivery-offers':offers, 'delivery-status':status};
  const actions = [];
  const markers = [];
  const hud = createRideHud({
    doc:{getElementById:id=>nodes[id]},
    getDeliveryState:()=>delivery,
    getPlayerLocation:()=>location,
    onDeliveryAction(action, id) {
      actions.push([action,id]);
      delivery.locatedRouteId = action === 'locate' ? id : null;
    },
    onDeliveryMarkerChange:marker=>markers.push(marker),
  });
  ctx.after(()=>hud.dispose());
  return {offers, status, actions, markers, update(state) {
    hud.update(state);
    return offers.innerHTML;
  }, press(dataset) {
    click({target:{closest:selector=>selector === '[data-delivery-route]' && dataset.deliveryRoute
      || selector === `[data-delivery-action="${dataset.deliveryAction}"]` ? {dataset} : null}});
  }};
}

test('五一广场空态可定位现役人行道取货点，取消后恢复，未接单', ctx=>{
  const view = fixture(ctx);
  const markup = view.update(spawn);
  assert.match(markup, /附近暂无可接配送单.*五一广场街口短单.*方.*直线 30 米/);
  const [,deliveryRoute,deliveryPickup] = markup.match(/data-delivery-route="([^"]+)" data-delivery-pickup="(far)"/);
  assert.equal(deliveryRoute, route.routeId);
  view.press({deliveryRoute,deliveryPickup});
  const located = view.update(spawn);
  assert.match(located, /data-delivery-action="clear-locate".*已定位最近取货点/);
  assert.doesNotMatch(located, /data-delivery-route/);
  assert.match(view.status.textContent, /五一广场街口短单/);
  assert.equal(view.markers.at(-1).point.x, route.pickup.x);
  assert.equal(view.markers.at(-1).point.z, route.pickup.z);
  view.press({deliveryAction:'clear-locate'});
  assert.equal(view.update(spawn), markup);
  assert.equal(view.markers.at(-1), null);
  assert.deepEqual(view.actions, [['locate',route.routeId],['clear-locate',undefined]]);
});

test('English guidance follows the nearest route when moving', async ctx=>{
  await setLocaleAsync('en');
  ctx.after(()=>setLocaleAsync('zh'));
  const view = fixture(ctx);
  const markup = view.update(spawn);
  assert.match(markup, /No delivery orders nearby.*Wuyi Square.*30 m.*Locate nearest pickup/);
  assert.doesNotMatch(markup, /\p{Script=Han}/u);
  assert.match(view.update(resolveDeliveryRouteForRun('pozi-walk-starter').pickup), /Pozi Street.*data-delivery-route="pozi-walk-starter"/);
});

test('缺失位置或无有限距离只保留原文', ctx=>{
  const view = fixture(ctx);
  const empty = '<p>附近暂无可接配送单</p>';
  for (const state of [null, {}, {x:NaN,z:93}, {x:Number.MAX_VALUE,z:Number.MAX_VALUE}]) {
    assert.equal(view.update(state), empty);
  }
  assert.equal(fixture(ctx,{location:null}).update(spawn), empty);
});

test('手机外、已有订单和配送中保持原有入口', ctx=>{
  assert.equal(fixture(ctx,{phone:false}).update(spawn), '');
  const available = fixture(ctx,{delivery:{offers:[{...route,canPickup:true}]}}).update(spawn);
  assert.match(available, /data-delivery-pickup="ready".*立即接单/);
  assert.doesNotMatch(available, /最近取货点|附近暂无/);
  const run = {status:'active',runId:'test',routeId:route.routeId,nextCheckpoint:0};
  assert.equal(fixture(ctx,{delivery:{run,route,offers:[]}}).update(spawn), '');
});
