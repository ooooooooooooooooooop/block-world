import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyMapPlaceCategory as classify, dealerMapPlaces, mapSearchResults } from '../src/app-map.mjs';
import { createNavigationFocusController, createRideHud, deliveryPickupTarget, resolveHudNavigation, streetPlayControls } from '../src/game-hud.mjs';
import { DELIVERY_ROUTES, resolveDeliveryRouteForRun } from '../src/delivery-routes.mjs';
import { RENTAL_SHOPS } from '../src/rental-shop.mjs';
import { VENUES } from '../src/venue-registry.mjs';
import { resolveUnifiedInteractionFrame } from '../src/actor-interaction.mjs';
import { resolvePrimary } from '../src/r17-primary-action.mjs';

test('五一新单已定位取货标记落在 v2 人行道，避开旧车道中心',()=>{
  const routeId='wuyi-walk-starter';
  const curb=resolveDeliveryRouteForRun(routeId).pickup;
  const legacy=resolveDeliveryRouteForRun(routeId,{routeVersion:1}).pickup;
  let marker;
  const hud=createRideHud({
    getDeliveryState:()=>({locatedRouteId:routeId,offers:[]}),
    onDeliveryMarkerChange:value=>{marker=value;},
  });
  try {
    hud.update({...legacy,yaw:0});
    assert.deepEqual([marker.kind,marker.point.x,marker.point.z],['pickup',curb.x,curb.z]);
    assert.notDeepEqual([marker.point.x,marker.point.z],[legacy.x,legacy.z]);
  } finally { hud.dispose(); }
});

test('配送标记优先于店名，普通商店和显式工作点不串类',()=>{
  assert.equal(classify({id:'delivery:pickup',mapCategory:'food',name:'茶铺'}),'work');
  assert.equal(classify({deliveryTargetKind:'handoff',name:'地铁口'}),'work');
  assert.equal(classify({name:'茶店',category:'work'}),'work');
  assert.equal(classify({name:'五一广场车行'}),'shop');
  assert.equal(classify({id:'nondelivery:1',name:'茶铺'}),'food');
});

test('0/16/32/48 ms 打工零地点、查车行、显式全城跨类、清空复原',()=>{
  const places=dealerMapPlaces;
  const scopedPlaces=places.filter(p=>classify(p)==='work');
  const search=(query,citywide=false)=>mapSearchResults({places,scopedPlaces,query,citywide,district:'其他区域',offers:DELIVERY_ROUTES});
  const initial=search('');
  assert.equal(initial.placeCount,0);
  assert.ok(initial.orderCount>0);
  const scoped=search('车行');
  assert.equal(scoped.placeCount,0);
  assert.match(scoped.buttonLabel,/全城跨类/);
  const expanded=search('车行',true);
  assert.equal(expanded.placeCount,RENTAL_SHOPS.length);
  assert.equal(expanded.orderCount,initial.orderCount);
  for(const shop of RENTAL_SHOPS){
    const place=expanded.results.find(p=>p.name===shop.name);
    assert.equal(place.streetAnchorId,shop.anchorId);
    assert.deepEqual(place.world,{x:shop.x,z:shop.z});
    assert.equal(classify(place),'shop');
  }
  assert.deepEqual(search('  ',true),initial);
  assert.equal(search('不存在的车行').buttonLabel,null);
  assert.equal(mapSearchResults({places,scopedPlaces,offers:DELIVERY_ROUTES,activeOrder:true}).orderCount,0);
});

test('茶→车→配送→取消恢复关注，已到达与室内无前进提示',()=>{
  const focus=createNavigationFocusController();
  const state={x:0,z:0,yaw:0};
  const tracked={id:'tea',short:'湘韵茶铺',world:{x:1,z:2},label:'北',distance:2};
  const hud=(extra={})=>resolveHudNavigation({state,tracked,navFocus:focus.snapshot(),...extra});
  assert.equal(hud().goal.id,'tea');
  const car=dealerMapPlaces[0];
  focus.selectPlace({id:car.id,name:car.name});
  const route={reachable:true,requestPoi:car,poiId:car.id,targetId:car.id};
  assert.deepEqual(hud({route}).goal.world,car.world);
  const arrived=hud({route,state:{...state,arrived:true,targetId:car.id}});
  assert.match(arrived.bearing,/已到达/);
  assert.doesNotMatch(arrived.bearing,/前行|茶铺/);
  assert.equal(hud({route,state:{...state,arrived:true,targetId:'old'}}).arrived,false);
  const order=DELIVERY_ROUTES[0];
  const deliveryTarget=deliveryPickupTarget(state,order);
  focus.selectDelivery({poiId:'delivery:pickup',name:order.name});
  assert.equal(hud({route,deliveryTarget}).deliveryTarget.point,order.pickup);
  assert.equal(hud({route,deliveryTarget}).goal,null);
  assert.match(hud({inside:true}).bearing,/第一人称/);
  assert.equal(hud({inside:true}).goal,undefined);
  focus.clearDelivery();
  focus.clearPlace();
  assert.equal(hud().goal.id,'tea');
});

test('1.401 米独立退出不标 E，1.4 米和柜台主动作与 D 一致',()=>{
  const shop=VENUES.find(v=>v.id==='youlan-tea');
  for(const [exitDist,station,expected] of [[1.401,null,null],[1.4,null,'venue-exit'],[1.4,{id:'tea'},'venue-service']]){
    const venue={venue:shop,inside:true,allowIndependentExit:true,exitDist,atExit:exitDist<=1.4,station};
    const interactionFrame=resolveUnifiedInteractionFrame({venue});
    const {buttons}=streetPlayControls({venue,interactionFrame});
    assert.ok(buttons.some(b=>b.action==='venue-exit'));
    const keys=buttons.filter(b=>b.key);
    assert.equal(keys.length,expected?1:0);
    assert.equal(keys[0]?.action??null,expected);
    assert.equal(keys[0]?.targetId??null,resolvePrimary(interactionFrame).targetId);
  }
});
