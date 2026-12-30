import {waitForLocalGround, walkIntoVenue} from './helpers/play-controls.mjs';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {startRoomServer} from '../server/room-server.mjs';
import {ACTIVITIES, FISHING_BAITS, FISHING_RODS, PRODUCTS, SCOOTER_RENTAL_SKU, VEHICLE_PRODUCTS} from '../src/economy-catalog.mjs';
import streetLife from '../data/street-life.json' with {type: 'json'};
import {resolveChromiumPath, resolvePlaywrightPath} from '../scripts/run-browser-tests.mjs';
import {ledger, reachStreetShop} from './browser-fishing.mjs';

const {chromium}=createRequire(import.meta.url)(resolvePlaywrightPath() || 'playwright');
const server=spawn(process.execPath,['scripts/serve.mjs',process.env.BROWSER_QA_ROOT || 'dist'],{
  env:{...process.env,PORT:'0'},stdio:['ignore','pipe','inherit'],windowsHide:true,
});
const serverExit=once(server,'exit');
const errors=[];
let browser,room,baseUrl;
const toys=Object.entries(PRODUCTS).filter(([, item]) =>
  ['wearable', 'consumable', 'reusable'].includes(item.kind));
const rods=Object.entries(FISHING_RODS).filter(([, item]) => item.price > 0);
const baits=Object.entries(FISHING_BAITS).filter(([, item]) => item.price > 0);
// A first paid rod is a draft until it has a paid bait. Exercise that pair
// before switching through the rest of the catalog.
const paidFishing=[rods[0],baits[0],...rods.slice(1),...baits.slice(1)];
const totalCost=[...toys,...paidFishing].reduce((sum,[,item])=>sum+item.price,0)+PRODUCTS[SCOOTER_RENTAL_SKU].price;
const noPhoto='#objectives,#first-photo-hint';
const click=(page,id)=>page.locator('#'+id).click();
const close=(page,id)=>page.locator('#'+id+' [data-close]').click();
const openPhoneApp=async(page,appId)=>{
  await page.locator('#phone-toggle').click();
  await page.locator(`#smartphone-shell [data-phone-app="${appId}"]`).click();
};
const action=(page,name,value)=>
  page.locator('[data-street-action="'+name+'"]'+(value?'[data-value="'+value+'"]':''));
const street=page=>page.evaluate(()=>window.__game.world.getStreetPlayState());
const wallet=async page=>(await ledger(page)).balance;
const verifyBalance=async(page,value)=>{
  try{
    await page.waitForFunction(value=>
      Number(document.querySelector('#wallet-balance').textContent.replace(/,/g,''))===value,value,{timeout:15_000});
  }catch(err){
    const actualUi=await page.locator('#wallet-balance').textContent();
    const actualLedger=(await ledger(page)).balance;
    throw new Error(`verifyBalance(${value}) failed: ui=${JSON.stringify(actualUi)} ledger=${actualLedger} (${err.message})`);
  }
};

async function openPlayer(locale,name) {
  const page=await browser.newPage({viewport:{width:1100,height:740},serviceWorkers:'block'});
  page.setDefaultTimeout(45_000);
  page.on('pageerror',error=>errors.push({locale,message:error.message}));
  page.on('console',entry=>{
    if(entry.type()==='error'||/GL_INVALID|CONTEXT_LOST|WebGL.*(?:error|context lost)/i.test(entry.text())){
      errors.push({locale,message:entry.text()});
    }
  });
  await page.addInitScript(()=>{
    localStorage.setItem('block-changsha-quality','low');
    document.addEventListener('webglcontextlost',()=>{window.qaContextLost=true;},true);
  });
  await page.goto(new URL('?debug=1',baseUrl).href);
  await page.locator('#welcome[data-boot-state="ready"]').waitFor({timeout:120_000});
  await page.locator('#welcome-language').selectOption(locale,{force:true});
  assert.equal(await page.locator('html').getAttribute('lang'),locale);
  assert.equal(await page.locator('#start-button').textContent(),locale==='en'?'Enter world':'进入世界');
  await click(page,'start-button');
  await page.locator('#character-editor').waitFor();
  await page.locator('#character-next').click();
  await page.locator('#character-nickname').fill(name);
  await page.locator('#character-confirm').click();
  await page.locator('#topbar').waitFor();
  await page.locator('#phone-toggle').waitFor();
  assert.equal(await page.locator(noPhoto).count(),0);
  assert.equal(await page.locator('[aria-modal="true"]:visible').count(),0);
  await verifyBalance(page,0);
  await page.evaluate(()=>window.__game.setTestTime(13));
  await reachStreetShop(page,'wuyi-tea');
  await page.evaluate(()=>window.__game.setManualSimulation(true));
  await openPhoneApp(page,'garage');
  await page.locator('#shop-panel').waitFor();
  assert.equal(await page.locator('#shop-title').textContent(),locale==='en'?'Street Shop':'街头小店');
  for(const [sku] of [...toys,...paidFishing]){
    assert.equal(await itemButton(page,'shop-panel','purchase',sku).count(),1,`missing purchase button for ${sku}`);
  }
  assert.equal(await itemButton(page,'shop-panel','purchase',SCOOTER_RENTAL_SKU).count(),1);
  await close(page,'shop-panel');
  return {page,name};
}

async function placeAtStall(page) {
  const stall=streetLife.spots.find(spot=>spot.id==='taiping-tofu');
  assert.ok(stall,'taiping-tofu missing from street-life.json');
  const position=await page.evaluate(async stall=>{
    const {world}=window.__game;
    for(const offset of [1.6,2.1,2.6,-1.6]){
      const pose={x:stall.x+offset,z:stall.z,yaw:Math.PI};
      if(await world.restore(pose)&&world.getStreetPlayState().candidate?.id===stall.id) return pose;
    }
    return null;
  },stall);
  assert.ok(position,'could not reach the Taiping tofu stall');
  return position;
}

// Advance the same world updates as the frame loop while keeping the Playwright
// clicks and the application's asynchronous ledger transactions in real time.
async function advance(page,seconds,command={}) {
  await page.evaluate(({seconds,command})=>{
    const {world}=window.__game;
    for(let elapsed=0;elapsed<seconds;elapsed+=.05)world.update(Math.min(.05,seconds-elapsed),command,false);
  },{seconds,command});
}

async function earnOrder(page,carry=false,expectedTaste) {
  const before=await wallet(page);
  await action(page,'order-start').click();
  const {order}=await street(page);
  assert.equal(order.phase,'cooking');
  if(expectedTaste){
    assert.equal(order.order.taste,expectedTaste);
    const expected={regular:'普通 85–105%',tender:'外酥里嫩 82–98%',crispy:'焦脆 100–112%'}[expectedTaste];
    assert.ok((await page.locator('#street-life-line').innerText()).includes(expected));
  }
  if(order.order.requiredNoodleStyle)await action(page,'order-noodles',order.order.requiredNoodleStyle).click();
  for(const item of order.order.requiredSelections)await action(page,'order-select',item).click();
  await advance(page,order.order.cookDuration*order.order.targetHeat.ideal);
  await action(page,'order-plate').click();
  if(expectedTaste)assert.match(await page.locator('#street-life-line').innerText(),/正合口味/);
  assert.equal((await street(page)).held?.kind,'order');
  if(carry){
    const beforeWalk=await page.evaluate(()=>window.__game.world.getState());
    await page.evaluate(()=>window.__game.setManualSimulation(false));
    await page.keyboard.down('w');
    try {
      await page.waitForFunction(({x,z})=>{
        const state=window.__game.world.getState();
        return Math.hypot(state.x-x,state.z-z)>.35;
      },beforeWalk,{timeout:8000});
    } finally {
      await page.keyboard.up('w');
      await page.evaluate(()=>window.__game.setManualSimulation(true));
    }
    assert.equal((await street(page)).held?.kind,'order');
  }
  await action(page,'order-deliver').click();
  await verifyBalance(page,before+ACTIVITIES['street-stall-order'].rewards.excellent);
  assert.equal((await street(page)).held,null);
}

// Note: street-skill-challenge (`trick-start`) HUD button was removed by design in commit 8ccfb005;
// main flow explicitly asserts `trick-start` absence rather than calling the removed HUD flow.

const itemButton=(page,panel,operation,sku)=>
  page.locator('#'+panel+' [data-economy-action="'+operation+'"][data-sku="'+sku+'"]');
const success=(page,panel,text)=>page.locator('#'+panel+' .economy-status[data-tone="success"]')
  .filter({hasText:text}).waitFor();

async function purchaseAndPlay(page) {
  await page.evaluate(()=>window.__game.setManualSimulation(false));
  await reachStreetShop(page,'wuyi-tea');
  await page.evaluate(()=>window.__game.setManualSimulation(true));
  let balance=await wallet(page);
  await openPhoneApp(page,'garage');
  for(const [sku,product] of toys){
    await itemButton(page,'shop-panel','purchase',sku).click();
    balance-=product.price;
    await verifyBalance(page,balance);
    await success(page,'shop-panel','已购买'+product.name+'。');
  }
  const rentalAtTea=itemButton(page,'shop-panel','purchase',SCOOTER_RENTAL_SKU);
  await rentalAtTea.click();
  await verifyBalance(page,balance);
  await page.locator('#shop-panel .economy-status[data-tone="error"]').waitFor();
  for(const [sku,product] of paidFishing){
    const openingLedger=await ledger(page);
    const buy=itemButton(page,'shop-panel','purchase',sku);
    await buy.click();
    balance-=product.price;
    await verifyBalance(page,balance);
    const operation=product.kind==='fishing-rod'?'select-rod':'select-bait';
    const select=itemButton(page,'shop-panel',operation,sku);
    await select.click();
    const needsPair=sku===rods[0][0];
    if(needsPair)await select.filter({hasText:operation==='select-rod'?'待配饵':'待配竿'}).waitFor();
    else await page.waitForFunction(({operation,sku})=>document.querySelector(
      '#shop-panel [data-economy-action="'+operation+'"][data-sku="'+sku+'"]')?.closest('article').classList.contains('is-equipped'),{operation,sku});
    const closingLedger=await ledger(page);
    const slot=product.kind==='fishing-rod'?'rodSku':'baitSku';
    if(needsPair)assert.deepEqual(closingLedger.fishingLoadout,openingLedger.fishingLoadout);
    else assert.equal(closingLedger.fishingLoadout[slot],sku);
    if(sku===baits[0][0])assert.equal(closingLedger.fishingLoadout.rodSku,rods[0][0]);
    assert.equal(closingLedger.inventory[sku],(openingLedger.inventory[sku]??0)+1);
    assert.equal(await buy.isDisabled(),product.kind==='fishing-rod');
  }
  await close(page,'shop-panel');
  await page.evaluate(()=>window.__game.setManualSimulation(false));
  await walkIntoVenue(page, 'taiping-dealership');
  const atCounter=await page.evaluate(()=>{
    const {world}=window.__game;
    for(let step=0;step<240;step++){
      const vi=world.getVenueInteraction?.();
      if(vi?.station)return true;
      const target=vi?.venue?.stations?.[0]?.position;
      const pos=vi?.position;
      if(!target||!pos)break;
      const dx=target.x-pos.x,dz=target.z-pos.z;
      world.update(0.05,{forward:dz<-0.1?1:dz>0.1?-1:0,right:dx>0.1?1:dx<-0.1?-1:0},false);
    }
    return Boolean(world.getVenueInteraction?.()?.station);
  });
  assert.ok(atCounter,'could not reach sales counter inside taiping-dealership');
  const serviceBtn=page.locator('#street-life-actions [data-street-action="venue-service"]');
  await serviceBtn.waitFor();
  await serviceBtn.click();
  await page.locator('#shop-panel').waitFor();
  const rental=itemButton(page,'shop-panel','purchase',SCOOTER_RENTAL_SKU);
  await rental.click();
  balance-=PRODUCTS[SCOOTER_RENTAL_SKU].price;
  await verifyBalance(page,balance);
  await success(page,'shop-panel','已购买'+PRODUCTS[SCOOTER_RENTAL_SKU].name+'。');
  assert.equal(await rental.isDisabled(),true);
  assert.equal((await rental.textContent()).trim(),'无需租用');
  await close(page,'shop-panel');
  const atExit=await page.evaluate(()=>{
    const {world}=window.__game;
    for(let step=0;step<240;step++){
      const vi=world.getVenueInteraction?.();
      if(!vi?.inside||vi.atExit)return true;
      const target=vi.venue?.interior?.entrance;
      const pos=vi.position;
      if(!target||!pos)break;
      const dx=target.x-pos.x,dz=target.z-pos.z;
      world.update(0.05,{forward:dz<-0.1?1:dz>0.1?-1:0,right:dx>0.1?1:dx<-0.1?-1:0},false);
    }
    return Boolean(window.__game.world.getVenueInteraction?.()?.atExit);
  });
  assert.ok(atExit,'could not return to taiping-dealership exit');
  await page.evaluate(()=>window.__game.world.exitVenue());
  await page.waitForFunction(()=>!window.__game.world.getVenueInteraction?.()?.inside);
  await page.evaluate(()=>window.__game.setManualSimulation(true));
  await openPhoneApp(page,'bag');
  await page.locator('#inventory-panel').waitFor();
  const inventorySkus=await page.locator('#inventory-panel article[data-sku]')
    .evaluateAll(cards=>cards.map(card=>card.dataset.sku));
  assert.deepEqual(inventorySkus.sort(),['bike',SCOOTER_RENTAL_SKU,...toys.map(([s])=>s),...paidFishing.map(([s])=>s)].sort());
  for(const [sku,product] of toys){
    const operation=product.kind==='wearable'?'equip':'use';
    await itemButton(page,'inventory-panel',operation,sku).click();
    await success(page,'inventory-panel',(operation==='equip'?'已装备':'已使用')+product.name+'。');
    const {toys}=await street(page);
    if(operation==='equip'){
      assert.equal(toys.equipment[product.slot],sku);
    }else if(sku==='confetti-cannon'||sku==='bubble-wand'){
      assert.equal(toys.action,sku==='confetti-cannon'?'gift':'blow',JSON.stringify(toys));
      assert.ok(toys.particles.active>0&&toys.particles.draws>0,JSON.stringify({sku,toys}));
    }else if(sku==='novelty-horn'){
      assert.equal(toys.action,'horn');
      assert.equal(toys.hornReady,false);
    }else if(product.effect.type==='use-street-toy'){
      assert.equal(toys.action,product.effect.gesture,sku);
      if(product.effect.status){
        assert.equal(toys.status,product.effect.status,sku);
        assert.ok(toys.statusRemainingMs>0);
      }
    }else{
      assert.equal(toys.status,product.effect.status);
      assert.ok(toys.statusRemainingMs>0);
    }
    await advance(page,1.7);
  }
  await close(page,'inventory-panel');
}

async function joinRoom({page,name}) {
  await openPhoneApp(page,'friends');
  await page.locator('#friends-panel').waitFor();
  await page.locator('#friends-name').fill(name);
  await page.locator('#friends-room').fill('ECONOMY');
  await page.locator('#friends-server').fill(room.url);
  await click(page,'friends-join');
  await click(page,'confirm-dialog-accept');
  await page.locator('#friends-actions').waitFor();
  await close(page,'friends-panel');
}

async function sitAtTea(page,index) {
  const seatId='wuyi-tea:stool:'+index;
  const tea=streetLife.spots.find(spot=>spot.id==='wuyi-tea');
  assert.ok(tea,'wuyi-tea missing from street-life.json');
  const pose=await page.evaluate(async({seatId,tea})=>{
    const {world}=window.__game;
    const {streetLifeStoolAnchors}=await import('/src/street-life.mjs');
    const anchor=streetLifeStoolAnchors(tea,{roads:[],areas:[],water:[],heightAt:()=>0},0).find(stool=>stool.seatId===seatId);
    const {x,z}=anchor;
    for(const [dx,dz] of [[0,0],[0,.42],[0,-.42],[.42,0],[-.42,0],[0,.7],[0,-.7]]){
      const pose={x:x+dx,z:z+dz};
      if(await world.restore(pose)&&world.getPlaceInteractionCandidate()?.anchor.seatId===seatId)return pose;
    }
    return null;
  },{seatId,tea});
  assert.ok(pose,'could not approach '+seatId);
  await action(page,'sit',seatId).click();
  assert.equal((await street(page)).seat?.seatId,seatId);
  return seatId;
}

async function verifyNoPhotography(page) {
  const photo=await page.evaluate(()=>{
    const {world,photo}=window.__game;
    const canvas=document.querySelector('#world');
    const gl=canvas.getContext('webgl2');
    const save=JSON.parse(localStorage.getItem('block-changsha-progress-v1'));
    return {camera:world.getState().photoMode,preview:Boolean(photo),
      photos:Object.keys(save?.journey?.photos??{}),stamps:save?.journey?.photoStamps??[],
      error:gl.getError(),lost:gl.isContextLost()||Boolean(window.qaContextLost)};
  });
  assert.deepEqual(photo,{camera:false,preview:false,photos:[],stamps:[],error:0,lost:false});
}

try {
  const [line]=await Promise.race([once(server.stdout,'data'),serverExit.then(()=>{throw Error('Game server exited');})]);
  baseUrl=JSON.parse(line.toString()).local;
  const gpuFlags=process.env.BROWSER_QA_NATIVE_GPU==='1'
    ?['--use-gl=angle','--use-angle=d3d11','--disable-software-rasterizer']
    :['--use-angle=swiftshader','--enable-unsafe-swiftshader'];
  browser=await chromium.launch({executablePath:resolveChromiumPath()||undefined,
    args:[...gpuFlags,'--enable-webgl','--ignore-gpu-blocklist']});
  const host=await openPlayer('zh-CN','长沙');
  const {page}=host;
  await placeAtStall(page);
  assert.equal(await action(page,'trick-start').count(),0,'trick-start HUD button was removed by design in 8ccfb005');
  await earnOrder(page,true,'regular');
  const orderReward=ACTIVITIES['street-stall-order'].rewards.excellent;
  const maxBaitPrice=Math.max(...paidFishing.filter(([,item])=>item.kind==='fishing-bait').map(([,item])=>item.price));
  const additionalOrders=Math.ceil(Math.max(0,totalCost+maxBaitPrice-await wallet(page))/orderReward);
  await placeAtStall(page);
  for(let index=0;index<additionalOrders;index++){
    await earnOrder(page,false,index%2?'crispy':'tender');
  }
  console.log('PASS: income earned through street stall orders');
  await purchaseAndPlay(page);
  console.log('PASS: street-stall-order income, carrying a bowl while walking, all toy effects, permanent rods, selectable consumable baits, and scooter rental pass lock');
  const guest=await openPlayer('en','Guest');
  room=await startRoomServer({port:0});
  await joinRoom(host);
  await joinRoom(guest);
  const firstSeat=await sitAtTea(page,0);
  const secondSeat=await sitAtTea(guest.page,1);
  for(const [player,other,seat] of [[host,guest,secondSeat],[guest,host,firstSeat]]){
    await player.page.waitForFunction(({name,seat})=>window.__game.world.inspectFriends()
      .some(peer=>peer.name===name&&peer.visible&&peer.seatId===seat),{name:other.name,seat});
    await verifyNoPhotography(player.page);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS: zh-CN/en, two players on distinct stools, zero photography or console/WebGL errors');
} finally {
  await browser?.close();
  await room?.close();
  server.kill();
  await serverExit;
}
