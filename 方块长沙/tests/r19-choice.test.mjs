import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import streetLifeCatalog from '../data/street-life.json' with {type:'json'};
import {DELIVERY_INTERACTION_ROUTES as routes} from '../src/delivery-routes.mjs';
import {quoteSharedRideFee} from '../src/economy-catalog.mjs';
import * as tea from '../src/changsha-milktea.mjs';
import * as noodles from '../src/noodle-shop.mjs';

const app=readFileSync(new URL('../src/app.mjs',import.meta.url),'utf8');
const source=app.slice(app.indexOf('const dockKinds='),app.indexOf('function cancelOrderPlan'));
const starter=routes.find(r=>r.routeId==='wuyi-walk-starter');
const pricing={hour:12,weather:'clear'};
function fixture(){
 const loads=[];
 const node=()=>({children:[],append(...items){this.children.push(...items);},replaceChildren(...items){this.children=items;}});
 const api=runInNewContext(source+';({deliveryChoices,mapPlaceGlyph,appendDeliveryDetails})',{
  streetLifeCatalog,quoteSharedRideFee,_milkTeaMod:tea,_noodleShopMod:noodles,
  MILK_TEA_BRANDS:tea.MILK_TEA_BRANDS,NOODLE_SHOPS:noodles.NOODLE_SHOPS,
  document:{createElement:node},localizedText:x=>x.zh,t:x=>x,formatCoins:String,
  scooterSession:{view:()=>({snapshot:{balance:8}})},economyPricingContext:()=>pricing,
  ensureGraph:async()=>loads.push('graph'),
 });
 return {...api,node,loads};
}
test('目录逐条取最后交货点，直距不冒充路程，未来线路不依赖固定编号',()=>{
 const {deliveryChoices}=fixture();
 for(const route of [...routes,{routeId:'future',pickup:{x:0,z:0},checkpoints:[{x:3,z:4}]}]){
  const end=route.checkpoints.at(-1);
  const choice=deliveryChoices(route,100,pricing);
  assert.equal(choice.meters,Math.hypot(end.x-route.pickup.x,end.z-route.pickup.z));
  assert.ok(choice.nearby.every(p=>p.meters<=400&&p.price>0));
 }
 assert.equal(deliveryChoices({...starter,checkpoints:[]},8,pricing),null);
});
test('五一实际起步费、余额边界、租约与餐饮目录',()=>{
 const {deliveryChoices}=fixture();
 const options=(balance,ride)=>deliveryChoices(starter,balance,pricing,ride).nearby;
 for(const [kind,id] of [['shared-bike','wuyi-bike-dock'],['shared-ebike','wuyi-dock']]){
  const fee=quoteSharedRideFee(kind,1),spot=streetLifeCatalog.spots.find(x=>x.id===id);
  const matches=p=>p.name===spot.label;
  assert.ok(fee>0);
  assert.equal(options(fee).find(matches).price,fee);
  assert.ok(!options(fee-1).some(matches));
  assert.ok(!options(100,true).some(matches));
 }
 assert.equal(options(0).length,0);
 assert.ok(options(100).some(x=>x.name===tea.MILK_TEA_BRANDS[0].name));
 assert.ok(routes.some(r=>deliveryChoices(r,100,pricing).nearby.some(x=>noodles.NOODLE_SHOPS.some(s=>s.name===x.name))));
});
test('车桩按锚点类型区分，未知名称不推断；只有主动展开才预热',()=>{
 const {mapPlaceGlyph,appendDeliveryDetails,node,loads}=fixture();
 assert.equal(mapPlaceGlyph({streetAnchorId:'wuyi-bike-dock'}),'🚲');
 assert.equal(mapPlaceGlyph({streetAnchorId:'wuyi-dock'}),'🛵');
 assert.equal(mapPlaceGlyph({name:'共享单车'},'fallback'),'fallback');
 const meta=node();appendDeliveryDetails(meta,starter);
 const details=meta.children[0];
 assert.match(details.children[0].textContent,/送达点.*直线/);
 details.ontoggle();assert.equal(loads.length,0);
 details.open=details.isConnected=true;details.ontoggle();
 assert.equal(loads.length,1);
 assert.ok(details.children.length>=4);
 assert.match(details.children[1].textContent,/当前余额.*到场/);
});
