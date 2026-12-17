import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createRequire} from 'node:module';
import {startRoomServer} from '../server/room-server.mjs';
import {ACTIVITIES, FISHING_BAITS, FISHING_RODS, PRODUCTS, SCOOTER_RENTAL_SKU, VEHICLE_PRODUCTS} from '../src/economy-catalog.mjs';
import {resolveChromiumPath, resolvePlaywrightPath} from '../scripts/run-browser-tests.mjs';
import {ledger} from './browser-fishing.mjs';

const {chromium}=createRequire(import.meta.url)(resolvePlaywrightPath() || 'playwright');
const server=spawn(process.execPath,['scripts/serve.mjs',process.env.BROWSER_QA_ROOT || 'dist'],{
  env:{...process.env,PORT:'0'},stdio:['ignore','pipe','inherit'],windowsHide:true,
});
const serverExit=once(server,'exit');
const errors=[];
let browser,room,baseUrl;
const shopPurchases=Object.entries(PRODUCTS).filter(([sku, item]) =>
  sku!==SCOOTER_RENTAL_SKU && !item.kind.startsWith('fishing-'));
const toys=shopPurchases.filter(([sku]) => !Object.hasOwn(VEHICLE_PRODUCTS, sku));
const paidFishing=Object.entries({...FISHING_RODS, ...FISHING_BAITS}).filter(([, item]) => item.price > 0);
const totalCost=[...shopPurchases,...paidFishing].reduce((sum,[,item])=>sum+item.price,0);
const noPhoto='#objectives,#first-photo-hint';
const click=(page,id)=>page.locator('#'+id).click();
const close=(page,id)=>page.locator('#'+id+' [data-close]').click();
const action=(page,name,value)=>
  page.locator('[data-street-action="'+name+'"]'+(value?'[data-value="'+value+'"]':''));
const street=page=>page.evaluate(()=>window.__game.world.getStreetPlayState());
const wallet=async page=>Number(await page.locator('#wallet-balance').textContent());
const verifyBalance=(page,value)=>page.waitForFunction(value=>
  document.querySelector('#wallet-balance').textContent===String(value),value);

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
  await page.locator('#character-confirm').click();
  await page.locator('#topbar').waitFor();
  assert.equal(await page.locator(noPhoto).count(),0);
  assert.equal(await page.locator('[aria-modal="true"]:visible').count(),0);
  await verifyBalance(page,0);
  await page.evaluate(()=>window.__game.setManualSimulation(true));
  await click(page,'shop-button');
  assert.equal(await page.locator('#shop-title').textContent(),locale==='en'?'Street Shop':'街头小店');
  assert.equal(await page.locator('#shop-panel [data-economy-action="purchase"]').count(),shopPurchases.length+paidFishing.length+1);
  await close(page,'shop-panel');
  return {page,name};
}

async function placeAtStall(page) {
  const position=await page.evaluate(async()=>{
    const {world}=window.__game;
    const stall=world.getStreetLifeSpots().find(spot=>spot.id==='taiping-tofu');
    for(const offset of [1.6,2.1,2.6,-1.6]){
      const pose={x:stall.x+offset,z:stall.z,yaw:Math.PI};
      if(await world.restore(pose)&&world.getStreetPlayState().candidate?.id===stall.id) return pose;
    }
    return null;
  });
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

async function earnOrder(page,carry=false) {
  const before=await wallet(page);
  await action(page,'order-start').click();
  const {order}=await street(page);
  assert.equal(order.phase,'cooking');
  if(order.order.requiredNoodleStyle)await action(page,'order-noodles',order.order.requiredNoodleStyle).click();
  for(const item of order.order.requiredSelections)await action(page,'order-select',item).click();
  await advance(page,order.order.cookDuration*order.order.targetHeat.ideal);
  await action(page,'order-plate').click();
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

async function earnTrick(page) {
  const before=await wallet(page);
  await action(page,'trick-start').click();
  let {trick}=await street(page);
  assert.equal(trick.phase,'active');
  for(let index=0;index<trick.totalSteps;index++){
    ({trick}=await street(page));
    assert.equal(trick.stepIndex,index);
    const step=trick.currentStep;
    await advance(page,(step.windowStart+step.windowEnd)/2-trick.elapsedSeconds);
    await action(page,'trick-input',step.action).click();
  }
  await verifyBalance(page,before+ACTIVITIES['street-skill-challenge'].rewards.excellent);
}

const itemButton=(page,panel,operation,sku)=>
  page.locator('#'+panel+' [data-economy-action="'+operation+'"][data-sku="'+sku+'"]');
const success=(page,panel,text)=>page.locator('#'+panel+' .economy-status[data-tone="success"]')
  .filter({hasText:text}).waitFor();

async function purchaseAndPlay(page) {
  await page.waitForFunction(()=>!window.__game.world.getState().loading);
  let balance=await wallet(page);
  await click(page,'shop-button');
  for(const [sku,product] of shopPurchases){
    await itemButton(page,'shop-panel','purchase',sku).click();
    balance-=product.price;
    await verifyBalance(page,balance);
    await success(page,'shop-panel','已购买'+product.name+'。');
  }
  const rental=itemButton(page,'shop-panel','purchase',SCOOTER_RENTAL_SKU);
  assert.equal(await rental.isDisabled(),true);
  assert.equal((await rental.textContent()).trim(),'无需租用');
  for(const [sku,product] of paidFishing){
    const openingLedger=await ledger(page);
    const buy=itemButton(page,'shop-panel','purchase',sku);
    await buy.click();
    balance-=product.price;
    await verifyBalance(page,balance);
    const operation=product.kind==='fishing-rod'?'select-rod':'select-bait';
    const select=itemButton(page,'shop-panel',operation,sku);
    await select.click();
    await page.waitForFunction(({operation,sku})=>document.querySelector(
      '#shop-panel [data-economy-action="'+operation+'"][data-sku="'+sku+'"]')?.closest('article').classList.contains('is-equipped'),{operation,sku});
    const closingLedger=await ledger(page);
    const slot=product.kind==='fishing-rod'?'rodSku':'baitSku';
    assert.equal(closingLedger.fishingLoadout[slot],sku);
    assert.equal(closingLedger.inventory[sku],(openingLedger.inventory[sku]??0)+1);
    assert.equal(await buy.isDisabled(),product.kind==='fishing-rod');
  }
  await close(page,'shop-panel');
  await click(page,'inventory-button');
  const inventorySkus=await page.locator('#inventory-panel article[data-sku]')
    .evaluateAll(cards=>cards.map(card=>card.dataset.sku));
  assert.deepEqual(inventorySkus.sort(),['bike',...Object.keys(PRODUCTS)
    .filter(sku=>sku!==SCOOTER_RENTAL_SKU)].sort());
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
    }else{
      assert.equal(toys.status,product.effect.status);
      assert.ok(toys.statusRemainingMs>0);
    }
    await advance(page,1.7);
  }
  await close(page,'inventory-panel');
}

async function joinRoom({page,name}) {
  await click(page,'friends-button');
  await page.locator('#friends-name').fill(name);
  await page.locator('#friends-room').fill('ECONOMY');
  await page.locator('#friends-server').fill(room.url);
  await click(page,'friends-join');
  await page.locator('#friends-actions').waitFor();
  await close(page,'friends-panel');
}

async function sitAtTea(page,index) {
  const seatId='wuyi-tea:stool:'+index;
  const pose=await page.evaluate(async seatId=>{
    const {world}=window.__game;
    const tea=world.getStreetLifeSpots().find(spot=>spot.id==='wuyi-tea');
    const {streetLifeStoolAnchors}=await import('/src/street-life.mjs');
    const anchor=streetLifeStoolAnchors(tea,{roads:[],areas:[],water:[],heightAt:()=>0},0).find(stool=>stool.seatId===seatId);
    const {x,z}=anchor;
    for(const [dx,dz] of [[0,0],[0,.42],[0,-.42],[.42,0],[-.42,0],[0,.7],[0,-.7]]){
      const pose={x:x+dx,z:z+dz};
      if(await world.restore(pose)&&world.getPlaceInteractionCandidate()?.anchor.seatId===seatId)return pose;
    }
    return null;
  },seatId);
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
  await earnOrder(page,true);
  await earnTrick(page);
  const orderReward=ACTIVITIES['street-stall-order'].rewards.excellent;
  const additionalOrders=Math.ceil(Math.max(0,totalCost-await wallet(page))/orderReward);
  await placeAtStall(page);
  for(let index=0;index<additionalOrders;index++){
    await earnOrder(page);
  }
  console.log('PASS: income from two activities and sufficient balance earned through short orders');
  await purchaseAndPlay(page);
  console.log('PASS: both income sources, carrying a bowl while walking, all toy effects, permanent rods and selectable consumable baits');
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
