import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir,writeFile} from 'node:fs/promises';
import {connect} from 'node:net';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {startRoomServer} from '../server/room-server.mjs';
import {MAX_PAYLOAD_BYTES, SOCIAL_CAPABILITY} from '../src/room-protocol.mjs';
import {CHARACTER_BIKE_CONTACTS} from '../src/character.mjs';
import {resolveChromiumPath,resolvePlaywrightPath} from '../scripts/run-browser-tests.mjs';
import {
  advanceFishing, castFishing, earnAndEquipStarterGear, fishingPhase, graphicsStatus, hookFishing, landFishing, ledger,
  reachFishingBank, streetButton, waitForBite,
} from './browser-fishing.mjs';

const {chromium}=createRequire(import.meta.url)(resolvePlaywrightPath()||'playwright');
const nativeGpu=(process.env.BROWSER_QA_NATIVE_GPU??(process.platform==='win32'?'1':'0'))==='1';
const evidenceDir=process.env.MULTIPLAYER_EVIDENCE_DIR;
const evidence={rounds:[]};
const save=async(name,data)=>{if(evidenceDir)await writeFile(join(evidenceDir,name),data);};
if(evidenceDir)await mkdir(evidenceDir,{recursive:true});
const preview=spawn(process.execPath,['scripts/serve.mjs',process.env.MULTIPLAYER_TEST_ROOT??'dist'],{
  env:{...process.env,PORT:'0'},stdio:['ignore','pipe','inherit'],windowsHide:true,
});
const previewExit=once(preview,'exit');
let room,base;
const browserServers=[];
const appearances={
  '湘江':{code:'p1-1211234',eyeShape:1,eyeSpacing:2,mouthShape:1},
  '五一':{code:'p1-2121234',eyeShape:2,eyeSpacing:1,mouthShape:2},
};
try {
  const [line]=await Promise.race([once(preview.stdout,'data'),previewExit.then(()=>{throw Error('dist preview exited');})]);
  base=new URL(JSON.parse(line.toString()).local);
  assert.notEqual(base.port,'0');
  room=await startRoomServer({port:0});
  const browserOptions={
    headless:true,executablePath:resolveChromiumPath()||undefined,
    args:[...(nativeGpu?[]:['--use-angle=swiftshader','--enable-unsafe-swiftshader']),
      '--enable-webgl','--ignore-gpu-blocklist',
      '--disable-background-timer-throttling','--disable-renderer-backgrounding'],
  };
  const errors=[];
  async function open(name,invited){
    const server=await chromium.launchServer(browserOptions);
    browserServers.push(server);
    const browser=await chromium.connect(server.wsEndpoint());
    const context=await browser.newContext({viewport:{width:960,height:640},hasTouch:true,permissions:['clipboard-read','clipboard-write']});
    await context.addInitScript(()=>{
      localStorage.setItem('block-changsha-quality','low');
      window.WebSocket=class extends WebSocket {
        constructor(...args){
          super(...args);
          window.roomTestSocket=this;
          this.addEventListener('message',({data})=>{
            const message=JSON.parse(data);
            if(message.type==='peer_sit')window.roomTestSeat=message;
            if(message.type==='drink_invite')window.roomTestDrinkInvite=message;
            if(message.type==='drink_result')window.roomTestDrinkResult=message;
          });
        }
      };
    });
    const page=await context.newPage();
    page.setDefaultTimeout(90_000);
    page.on('pageerror',error=>errors.push(error.message));
    page.on('console',entry=>{
      if(entry.type()==='error'||/GL_INVALID|CONTEXT_LOST|WebGL.*(?:error|context lost)/i.test(entry.text())){
        errors.push(entry.text());
      }
    });
    const sockets=[],modules=[],frames=[];
    page.on('websocket',socket=>{
      sockets.push(socket.url());
      for(const [event,direction] of [['framesent','out'],['framereceived','in']]){
        socket.on(event,({payload})=>{
          if(Buffer.byteLength(payload)>MAX_PAYLOAD_BYTES)errors.push('room packet exceeded UTF-8 byte limit');
          const message=JSON.parse(String(payload));
          if(message.type==='state'||message.type==='peer_state'){
            if(Object.hasOwn(message,'avatar'))errors.push('unexpected appearance in position packet');
          }else frames.push({direction,message});
        });
      }
    });
    page.on('request',request=>{if(/\/(room-protocol|multiplayer-(client|peers))\.mjs$/.test(request.url()))modules.push(request.url());});
    const url=new URL('?debug=1',base);
    if(invited){url.searchParams.set('room','WAVE3');url.searchParams.set('roomServer',room.url);}
    await page.goto(url.href,{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>window.__game?.world.getState().activeChunks>0);
    await page.waitForFunction(()=>navigator.serviceWorker.controller);
    assert.equal(await page.evaluate(async()=>Boolean(await caches.match('/src/multiplayer-client.mjs'))),false);
    await page.locator('#start-button').click();
    await page.locator('#character-editor').waitFor();
    const {code,...face}=appearances[name];
    // Body tab is active by default (skinTone slot = 'skin').
    await page.locator('#character-panel-body .workshop-swatches button').nth(1).click();
    await page.locator('#character-tab-features').click();
    for(const [field,value] of Object.entries(face)){
      await page.locator(`#character-${field}-${value}`).click();
    }
    await page.locator('#character-tab-hair').click();
    await page.locator('#character-hairStyle-2').click();
    await page.locator('#character-panel-hair .workshop-swatches button').nth(3).click();
    await page.locator('#character-tab-wardrobe').click();
    await page.locator('#character-panel-wardrobe .workshop-swatches button').nth(4).click();
    await page.locator('#character-next').click();
    await page.locator('#character-nickname').fill(name);
    await page.locator('#character-confirm').click();
    await page.locator('#phone-toggle').waitFor();
    await page.evaluate(()=>window.__game.setTestTime(13));
    assert.deepEqual(sockets,[]);
    assert.deepEqual(modules,[]);
    await openFriends(page);
    assert.equal(await page.locator('#friends-room').inputValue(),invited?'WAVE3':'');
    assert.equal(await page.locator('#friends-server').inputValue(),invited?room.url:`ws://${base.host}/__game_room`);
    assert.deepEqual(sockets,[]);
    assert.deepEqual(modules,[]);
    await page.locator('#friends-name').fill(name);
    if(!invited){
      await page.locator('#friends-room').fill('WAVE3');
      await page.locator('#friends-server').fill(room.url);
    }
    await page.locator('#friends-join').click();
    await page.locator('#confirm-dialog-accept').click();
    await page.locator('#friends-actions').waitFor();
    assert.equal(sockets.length,1);
    assert.equal(modules.length,3);
    console.log(`OK ${invited?'guest':'host'} loaded and joined`);
    await close(panel(page));
    return {page,frames,code,name};
  }
  const panel=page=>page.locator('#friends-panel');
  const close=locator=>locator.locator('[data-close]').click();
  const openFriends=async page=>{
    await page.locator('#phone-toggle').click();
    await page.locator('#smartphone-shell [data-phone-app="friends"]').click();
  };
  const openSettings=async page=>{
    await page.locator('#phone-toggle').click();
    await page.locator('#smartphone-shell [data-phone-app="settings"]').click();
    await page.locator('#phone-app-content [data-phone-action="game-settings"]').click();
  };
  const peer=(page,condition,arg)=>page.waitForFunction(condition,arg);
  const restore=async(page,position)=>{
    assert.equal(await page.evaluate(p=>window.__game.world.restore(p),position),true,JSON.stringify(position));
  };
  const playerA=await open('湘江',false);
  const playerB=await open('五一',true);
  const {page:a}=playerA,{page:b}=playerB;
  for(const [page,name] of [[a,'五一'],[b,'湘江']]){
    await peer(page,n=>window.__game.world.inspectFriends().some(p=>p.name===n&&p.visible),name);
  }

  const meshSnapshot=page=>page.evaluate(()=>{
    const {world}=window.__game;
    const {scene}=world.debug.getRoomTestContext();
    const remote=scene.children.find(node=>node.name==='room-peer');
    const local=scene.children.flatMap(node=>node.children).find(node=>node.name==='block-person-player'&&node.parent!==remote);
    const describe=person=>{
      const head=person.getObjectByName('head');
      const meshes=head.parent.children.filter(node=>/^(eye-white|eye-pupil|mouth|head|hair-)/.test(node.name));
      meshes.push(person.getObjectByName('shirt-body'));
      return meshes.map(node=>({
        name:node.name, position:node.position.toArray(), scale:node.scale.toArray(),
        size:['width','height','depth'].map(key=>node.geometry.parameters[key]), color:node.material.color.getHex(),
      }));
    };
    return {
      peer:world.inspectFriends()[0],
      local:describe(local),
      remote:describe(remote.getObjectByName('block-person-player')),
    };
  });
  async function saveRemotePortrait(page,name){
    if(!evidenceDir)return;
    const png=await page.evaluate(()=>{
      const {world}=window.__game;
      const {scene}=world.debug.getRoomTestContext();
      const camera=scene.children.find(node=>node.isPerspectiveCamera);
      const remote=scene.children.find(node=>node.name==='room-peer');
      const head=remote.getObjectByName('head');
      const previous=camera.clone(false);
      try{
        const centre=head.getWorldPosition(camera.position.clone());
        camera.position.copy(remote.localToWorld(camera.position.clone().set(0,1.57,-.85)));
        camera.lookAt(centre);
        camera.fov=40;
        camera.updateProjectionMatrix();
        world.render();
        return document.getElementById('world').toDataURL('image/png').split(',')[1];
      }finally{
        camera.copy(previous,false);
        camera.updateMatrixWorld(true);
        world.render();
      }
    });
    await save(name,Buffer.from(png,'base64'));
  }
  async function reconcile(first,second,stage){
    const firstFrame=first.frames.findLast(({message})=>message.type==='peer_join');
    const secondFrame=second.frames.findLast(({message})=>message.type==='welcome');
    assert.deepEqual([firstFrame.direction,firstFrame.message.avatar],['in',second.code]);
    assert.deepEqual([secondFrame.direction,secondFrame.message.peers[0]?.avatar],['in',first.code]);
    const views=await Promise.all([first,second].map(({page})=>meshSnapshot(page)));
    assert.deepEqual(views[0].remote,views[1].local);
    assert.deepEqual(views[1].remote,views[0].local);
    const face=meshes=>meshes.filter(mesh=>/^(eye-|mouth)/.test(mesh.name));
    views[0].local.forEach((mesh,index)=>{
      if(!face([mesh]).length)assert.deepEqual(mesh,views[1].local[index]);
    });
    for(const name of ['eye-white','eye-pupil','mouth']){
      const own=views[0].local.find(mesh=>mesh.name===name),other=views[1].local.find(mesh=>mesh.name===name);
      assert.notDeepEqual(own.scale,other.scale);
      assert.notDeepEqual(own.position,other.position);
    }
    const clients=[first,second].map(({code,name,frames},index)=>{
      assert.equal(frames.findLast(({message})=>message.type==='join').message.avatar,code);
      assert.equal(views[index].peer.avatar,index?first.code:second.code);
      return {name,code,...views[index],frames:[...frames]};
    });
    evidence.rounds.push({stage,clients});
    await saveRemotePortrait(first.page,stage+'-first-client-remote.png');
    await saveRemotePortrait(second.page,stage+'-second-client-remote.png');
    console.log('OK appearance and actual face meshes: '+stage);
  }
  await restore(a,{x:-3061.4,z:123.75,yaw:Math.PI});
  await restore(b,{x:-3060,z:123.76,yaw:Math.PI});
  for(const [page,x] of [[a,-3060],[b,-3061.4]])await peer(page,x=>Math.abs(window.__game.world.inspectFriends()[0]?.global.x-x)<.03,x);
  await reconcile(playerA,playerB,'a-first');
  const sendSocial=(page,message)=>page.evaluate(fields=>window.roomTestSocket.send(JSON.stringify({v:1,...fields})),message);
  const hostId=playerA.frames.findLast(({message})=>message.type==='welcome').message.peerId;
  const guestId=playerB.frames.findLast(({message})=>message.type==='welcome').message.peerId;
  for(const player of [playerA,playerB]){
    assert.equal(player.frames.findLast(({message})=>message.type==='welcome').message.social,SOCIAL_CAPABILITY);
  }
  const firstSeat='wuyi-tea:stool:0',secondSeat='wuyi-tea:stool:1';
  await sendSocial(a,{type:'sit',seatId:firstSeat});
  await peer(b,seatId=>window.__game.world.inspectFriends()[0]?.seatId===seatId,firstSeat);
  await sendSocial(b,{type:'sit',seatId:secondSeat});
  await peer(a,seatId=>window.__game.world.inspectFriends()[0]?.seatId===seatId,secondSeat);
  await sendSocial(a,{type:'wear',productId:'funny-mask',balance:999,inventory:['funny-mask']});
  await peer(b,()=>window.__game.world.inspectFriends()[0]?.socialEffects.includes('funny-mask'));
  const look=playerB.frames.findLast(({message})=>message.type==='peer_wear').message;
  assert.deepEqual(look,{v:1,type:'peer_wear',peerId:hostId,productId:'funny-mask'});
  for(const [inviteSeq,accepted] of [[0,true],[1,false]]){
    await sendSocial(a,{type:'drink_invite',targetId:guestId,inviteSeq,drinkId:'iced-drink'});
    await peer(b,seq=>window.roomTestDrinkInvite?.inviteSeq===seq,inviteSeq);
    await sendSocial(b,{type:'drink_reply',targetId:hostId,inviteSeq,accepted});
    await peer(a,seq=>window.roomTestDrinkResult?.inviteSeq===seq,inviteSeq);
    const result=await a.evaluate(()=>window.roomTestDrinkResult);
    assert.deepEqual(result,{v:1,type:'drink_result',peerId:hostId,targetId:guestId,inviteSeq,drinkId:'iced-drink',accepted});
  }
  await a.evaluate(()=>window.roomTestSocket.close(4000,'WP6 reconnect'));
  await b.waitForFunction(()=>window.__game.world.inspectFriends().length===0);
  await sendSocial(b,{type:'sit',seatId:firstSeat});
  await b.waitForFunction(({guestId,firstSeat})=>window.roomTestSeat?.peerId===guestId&&window.roomTestSeat.seatId===firstSeat,
    {guestId,firstSeat}, {timeout:5000});
  await openFriends(a);
  await a.locator('#friends-form').waitFor();
  await a.locator('#friends-join').click();
  await a.locator('#confirm-dialog-accept').click();
  await a.locator('#friends-actions').waitFor();
  await close(panel(a));
  for(const page of [a,b])await peer(page,()=>window.__game.world.inspectFriends()[0]?.visible);
  await reconcile(playerB,playerA,'b-first-a-reconnected');
  await peer(a,seatId=>window.__game.world.inspectFriends()[0]?.seatId===seatId,firstSeat);
  await sendSocial(b,{type:'stand',seatId:firstSeat});
  await peer(a,()=>window.__game.world.inspectFriends()[0]?.seatId===null);
  for(const sample of evidence.rounds[0].clients){
    assert.deepEqual(sample.remote,evidence.rounds[1].clients.find(client=>client.name===sample.name).remote);
  }

  await openFriends(a);
  await a.locator('#friends-copy').click();
  const copied=new URL(await a.evaluate(()=>navigator.clipboard.readText()));
  assert.equal(copied.searchParams.get('room'),'WAVE3');
  assert.equal(copied.searchParams.get('roomServer'),room.url);
  await a.locator('#friends-bubble').selectOption('meal');
  await a.locator('#friends-send').click();
  await peer(b,()=>window.__game.world.inspectFriends()[0]?.bubble==='恰饭冒');
  console.log('OK explicit join, invite and dialect bubble');

  await openSettings(a);
  await a.locator('#language-setting').selectOption('en');
  await close(a.locator('#settings-panel'));
  for(const [width,height] of [[390,640],[390,844],[844,390]]){
    await a.setViewportSize({width,height});
    const phoneToggle=a.locator('#phone-toggle');
    const toggleBox=await phoneToggle.boundingBox();
    assert.ok(toggleBox.width>=40&&toggleBox.height>=40);
    await phoneToggle.click();
    const entry=a.locator('#smartphone-shell [data-phone-app="friends"]');
    const entryBox=await entry.boundingBox();
    assert.ok(entryBox.width>=40&&entryBox.height>=40);
    await entry.click();
    assert.equal(await a.locator('#friends-title').textContent(),'Roam with friends');
    assert.equal(await a.locator('#friends-bubble option:checked').textContent(),'Have you eaten?');
    const layout=await a.evaluate(()=>{
      const panel=document.getElementById('friends-panel');
      const controls=[...panel.querySelectorAll('input,select,button')].filter(node=>node.getClientRects().length);
      const items=controls.map(node=>({id:node.id||node.className,rect:node.getBoundingClientRect().toJSON()}));
      const overlap=items.flatMap(({id,rect:a},i)=>items.slice(i+1).filter(({rect:b})=>
        Math.min(a.right,b.right)-Math.max(a.left,b.left)>1&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1).map(b=>[id,b.id]));
      return {items,overlap,overflow:panel.scrollWidth>panel.clientWidth||document.documentElement.scrollWidth>innerWidth};
    });
    assert.equal(layout.overflow,false,JSON.stringify(layout));
    assert.deepEqual(layout.overlap,[]);
    const controls=panel(a).locator('input:visible,select:visible,button:visible');
    assert.equal(await controls.count(),layout.items.length);
    for(const [index,{id,rect}] of layout.items.entries()){
      assert.ok(rect.width>=40&&rect.height>=40,id);
      // The friends panel is vertically scrollable in landscape. Check every
      // control after scrolling it into view, including controls below the fold.
      const control=controls.nth(index);
      await control.scrollIntoViewIfNeeded();
      const box=await control.boundingBox();
      assert.ok(box && box.x>=0 && box.x+box.width<=width && box.y>=0 && box.y+box.height<=height,id);
    }
    await close(panel(a));
  }
  await a.setViewportSize({width:960,height:640});
  console.log('OK three touch viewports');

  // Walk west along the mapped Wuyi Avenue lane across the -3072 m chunk edge.
  await restore(a,{x:-3071,z:123.7,yaw:-Math.PI/2});
  await restore(b,{x:-5300.98,z:-56.91});
  await restore(b,{x:-3078,z:123.65,yaw:Math.PI/2});
  await peer(a,()=>window.__game.world.inspectFriends().some(p=>p.visible&&Math.abs(p.target.x+3078)<.05));
  await peer(b,()=>window.__game.world.inspectFriends().some(p=>p.visible&&Math.abs(p.target.x+3071)<.05));
  await a.evaluate(async()=>{
    const {world,setManualSimulation}=window.__game;
    const deadline=performance.now()+60_000;
    const maxWalkSteps=100;
    const batchSize=10;
    const nextFrame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    const checkDeadline=(phase,walkSteps)=>{
      if(performance.now()>deadline){
        const state=world.getState();
        throw new Error(`chunk crossing timed out during ${phase}: x=${state.x}, walkSteps=${walkSteps}, loading=${state.loading}`);
      }
    };
    setManualSimulation(true);
    try{
      // Push -4_0 neighbor loading via the existing update path before walking.
      world.update(1/60,{},false);
      while(world.getState().loading){
        checkDeadline('neighbor-preload',0);
        await nextFrame();
        world.update(1/60,{},false);
      }
      let walkSteps=0;
      while(walkSteps<maxWalkSteps&&world.getState().x>=-3072){
        checkDeadline('walk',walkSteps);
        if(world.getState().loading){
          await nextFrame();
          world.update(1/60,{},false);
          continue;
        }
        const steps=Math.min(batchSize,maxWalkSteps-walkSteps);
        for(let i=0;i<steps;i++){
          world.update(1/60,{forward:1},false);
          walkSteps++;
        }
        await nextFrame();
      }
    }finally{
      world.stopMovement();
      setManualSimulation(false);
    }
  });
  const crossed=await a.evaluate(()=>window.__game.world.getState().x);
  assert.ok(crossed<-3072,`did not cross mapped chunk edge: ${crossed}`);
  for(const [page,name,expectedOrigin] of [[a,'五一',-3072],[b,'湘江',-4096]]){
    await peer(page,({name,expectedOrigin})=>{
      const p=window.__game.world.inspectFriends()[0];
      return p?.name===name&&p.visible&&p.target.x<-3072&&Math.abs(p.global.x-p.target.x)<.08
        &&Math.abs(p.global.x-p.local[0]-expectedOrigin)<1e-5;
    },{name,expectedOrigin});
  }
  // There is no shared dock at this crossing. Park a saved bicycle first,
  // then check that the peer observes the actual walk -> ride transition.
  const parked=await a.evaluate(async()=>{
    const {world}=window.__game;
    const {x,y,z,yaw,distanceWalked}=world.getState();
    if(!await world.restore({x,y,z,yaw,distanceWalked,
      mobility:{version:1,vehicleKind:'bike',mode:'ride',heading:yaw,speed:0,distanceRidden:0}}))return false;
    return world.getState().mobility.mode==='ride'&&world.requestBikeToggle().accepted&&world.getState().mobility.mode==='walk';
  });
  assert.equal(parked,true);
  await peer(b,()=>window.__game.world.inspectFriends()[0]?.target.mode==='walk');
  const mount=await a.evaluate(()=>window.__game.world.requestBikeToggle());
  assert.equal(mount.accepted,true,JSON.stringify(mount));
  await peer(b,()=>window.__game.world.inspectFriends()[0]?.bike&&window.__game.world.inspectFriends()[0].target.mode==='bike');
  console.log('OK real chunk crossing, independent render origins and bicycle mount');
  const turned=await a.evaluate(()=>{
    const {world,setManualSimulation}=window.__game;
    const before=world.getState().bodyYaw;
    setManualSimulation(true);
    try{
      for(let i=0;i<18;i++)world.update(1/60,{forward:1,right:1},false);
      return {before,after:world.getState().bodyYaw,mode:world.getState().mobility.mode};
    }finally{setManualSimulation(false);}
  });
  assert.ok(Math.abs(turned.after-turned.before)>.1,JSON.stringify(turned));
  await b.waitForFunction(yaw=>{
    const peer=window.__game.world.inspectFriends()[0];
    const difference=angle=>Math.abs(Math.atan2(Math.sin(angle-yaw),Math.cos(angle-yaw)));
    return peer?.bike&&difference(peer.target.yaw)<.01&&difference(peer.global.yaw)<.02;
  },turned.after,{timeout:15_000});
  evidence.bike=await b.evaluate(c=>{
    const {Vector3,scene}=window.__game.world.debug.getRoomTestContext();
    const peer=scene.children.find(node=>node.name==='room-peer');
    const bike=peer.getObjectByName('shared-bike');
    const person=peer.getObjectByName('block-person-player');
    const pelvis=person.getObjectByName('pelvis');
    const seat=pelvis.localToWorld(new Vector3(0,-pelvis.geometry.parameters.height/2,0));
    const hands=[];
    person.traverse(node=>{if(node.name==='hand')hands.push(node.parent);});
    const gripErrors=hands.map((hand,i)=>hand.getWorldPosition(new Vector3()).distanceTo(
      bike.localToWorld(new Vector3((i?1:-1)*c.gripX,c.gripY,c.steeringPivotZ+c.gripZ)),
    ));
    return {yaw:peer.rotation.y, gripErrors, saddleError:seat.distanceTo(bike.localToWorld(new Vector3(...c.saddle)))};
  },CHARACTER_BIKE_CONTACTS);
  assert.equal(evidence.bike.gripErrors.length,2);
  assert.ok([...evidence.bike.gripErrors,evidence.bike.saddleError].every(error=>error<.01),JSON.stringify(evidence.bike));
  evidence.bike.turn=turned;
  console.log('OK remote bicycle turn, hands on grips and rider on saddle');

  // Pick up tofu through the live stall interaction at the mapped Taiping Street stall.
  const food=await a.evaluate(async()=>{
    const {world,setManualSimulation}=window.__game;
    const x=-3306.75,z=252.73;
    setManualSimulation(true);
    for(const [dx,dz] of [[0,2],[0,-2],[2,0],[-2,0],[0,3],[3,0],[-3,0]]){
      const yaw=Math.atan2(-dx,dz);
      if(!await world.restore({x:x+dx,z:z+dz,yaw}))continue;
      if(world.getStreetPlayState().candidate?.interactionKind!=='food-stinky-tofu'||!world.actStreetPlay('interact'))continue;
      for(let i=0;i<32;i++)world.update(.1,{},false);
      world.actStreetPlay('serve');
      if(world.getStreetPlayState().held?.visual==='tofu-cup')return world.getState();
    }
    return null;
  });
  assert.ok(food,'Taiping Street stall did not yield tofu');
  const near=await b.evaluate(async({x,z})=>{
    const world=window.__game.world;
    for(const [dx,dz] of [[1.25,0],[-1.25,0],[0,1.25],[0,-1.25],[1.5,1],[-1.5,-1]]){
      if(await world.restore({x:x+dx,z:z+dz}))return true;
    }
    return false;
  },food);
  assert.equal(near,true);
  await peer(b,()=>window.__game.world.inspectFriends()[0]?.held==='tofu-cup');
  await restore(a,{x:-3061.4,z:123.75,yaw:Math.PI});
  await restore(b,{x:-3060,z:123.76,yaw:Math.PI});
  await peer(b,()=>Math.abs(window.__game.world.inspectFriends()[0]?.global.x+3061.4)<.05);
  await openFriends(a);
  await a.locator('#friends-pose').selectOption('raise-fish');
  await a.locator('#friends-strike-pose').click();
  await peer(b,()=>window.__game.world.inspectFriends()[0]?.pose==='raise-fish'&&window.__game.world.inspectFriends()[0]?.held==='fish-trophy');
  await openFriends(a);
  await a.locator('#friends-pose').selectOption('peace');
  await a.locator('#friends-strike-pose').click();
  await peer(b,()=>window.__game.world.inspectFriends()[0]?.pose==='peace');
  await b.keyboard.press('c');
  await b.locator('#photo-view').selectOption('selfie');
  await b.evaluate(()=>window.__game.world.setTimeOfDay(13));
  await b.evaluate(()=>{
    const {Box3,Vector3,scene}=window.__game.world.debug.getRoomTestContext();
    const camera=scene.children.find(node=>node.isPerspectiveCamera);
    const drawImage=CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage=function(source,...rest){
      if(source===document.getElementById('world')){
        CanvasRenderingContext2D.prototype.drawImage=drawImage;
        const remote=scene.children.find(node=>node.name==='room-peer');
        const local=scene.children.flatMap(node=>node.children)
          .find(node=>node.name==='block-person-player'&&node.parent!==remote);
        const measure=(label,meshes)=>{
          const bounds=new Box3();
          for(const mesh of meshes){
            mesh.geometry.computeBoundingBox();
            mesh.updateWorldMatrix(true,false);
            const {min,max}=mesh.geometry.boundingBox;
            for(const x of [min.x,max.x])for(const y of [min.y,max.y])for(const z of [min.z,max.z]){
              bounds.expandByPoint(new Vector3(x,y,z).applyMatrix4(mesh.matrixWorld).project(camera));
            }
          }
          return {label,min:bounds.min.toArray(),max:bounds.max.toArray()};
        };
        window.roomPhotoBounds=[local,remote].map(actor=>{
          const head=actor.getObjectByName('head');
          const shoes=[];
          actor.traverse(node=>{if(node.name==='shoe')shoes.push(node);});
          return {
            head:measure('head and hair',head.parent.children.filter(node=>node===head||node.name.startsWith('hair-'))),
            feet:measure('shoes',shoes),
          };
        });
      }
      return drawImage.call(this,source,...rest);
    };
  });
  await b.locator('#shutter').click();
  await b.waitForFunction(()=>document.getElementById('preview-image').naturalWidth>0);
  const capture=await b.evaluate(()=>window.__game.world.getLastCapture());
  assert.ok(capture.visiblePeople.some(person=>person.name==='湘江'&&person.faceVisible),JSON.stringify(capture.visiblePeople));
  assert.ok(capture.visiblePeople.some(person=>person.id==='player'&&person.faceVisible),JSON.stringify(capture.visiblePeople));
  evidence.capture=capture;
  evidence.photoBounds=await b.evaluate(()=>window.roomPhotoBounds);
  if(evidenceDir){
    const png=Buffer.from(await b.evaluate(async()=>{
      const reader=new FileReader();
      return new Promise(resolve=>{
        reader.onload=()=>resolve(reader.result.split(',')[1]);
        reader.readAsDataURL(window.__game.photo);
      });
    }),'base64');
    await save('duo-selfie.png',png);
  }
  for(const parts of evidence.photoBounds){
    for(const bounds of Object.values(parts)){
      assert.ok([...bounds.min,...bounds.max].every(value=>Math.abs(value)<1),JSON.stringify(evidence.photoBounds));
    }
  }
  console.log('OK held tofu, pose, both actors in exported selfie');

  await close(b.locator('#photo-preview'));
  await b.locator('#exit-photo').click();
  for(const player of [a,b]){
    await player.evaluate(()=>window.__game.setTestTime(13));
    await earnAndEquipStarterGear(player);
  }
  await reachFishingBank(a, -1.2);
  await reachFishingBank(b, 1.2);
  for(const page of [a,b]){
    await page.evaluate(()=>{
      window.__game.setManualSimulation(true);
      const original=CanvasRenderingContext2D.prototype.fillText;
      window.roomFishLabels=new WeakMap();
      CanvasRenderingContext2D.prototype.fillText=function(text,...args){
        if(/^\d+ (?:克|g)$/.test(text))window.roomFishLabels.set(this.canvas,text);
        return original.call(this,text,...args);
      };
    });
  }
  for(const [angler,observer] of [[a,b],[b,a]]){
    const before=await ledger(observer);
    await castFishing(angler);
    await advanceFishing(angler,.25);
    await peer(observer,()=>{
      const remote=window.__game.world.inspectFriends()[0];
      const rig=window.__game.world.debug.getRoomTestContext().scene.getObjectByName('fishing-rig-'+remote?.id);
      return remote?.visible&&remote.fishing?.phase==='casting'&&remote.fishing.castProgress>0
        &&rig?.visible&&rig.getObjectByName('fishing-rod')?.visible;
    });
    await waitForBite(angler);
    await hookFishing(angler);
    await advanceFishing(angler,.2);
    await peer(observer,()=>{
      const remote=window.__game.world.inspectFriends()[0];
      const rig=window.__game.world.debug.getRoomTestContext().scene.getObjectByName('fishing-rig-'+remote?.id);
      return remote?.fishing?.phase==='fighting'&&remote.fishing.bend>0&&remote.fishing.tension>0
        &&rig?.getObjectByName('fishing-line')?.visible;
    });
    let fish=await landFishing(angler);
    for(let attempt=1;fish.kind!=='fish'&&attempt<8;attempt++){
      await streetButton(angler,'release').click();
      await fishingPhase(angler,'idle');
      await castFishing(angler);
      await waitForBite(angler);
      await hookFishing(angler);
      fish=await landFishing(angler);
    }
    assert.equal(fish.kind,'fish','eight casts produced no fish to display');
    await streetButton(angler,'hold').click();
    await peer(observer,({weightG,id})=>{
      const remote=window.__game.world.inspectFriends()[0];
      const actor=window.__game.world.debug.getRoomTestContext().scene.children.find(node=>node.name==='room-peer'&&node.visible);
      const hand=actor?.getObjectByName('street-life-hand');
      const weightSprite=actor?.children.some(node=>{
        const text=node.isSprite&&node.visible&&window.roomFishLabels.get(node.material.map?.image);
        return text===weightG+' 克'||text===weightG+' g';
      });
      return remote?.fishing?.phase==='caught'&&remote.fishing.fishId===id&&remote.fishing.weightG===weightG
        &&remote.pose==='raise-fish'&&hand?.userData.fishTrophy?.speciesId===id
        &&hand.children.some(node=>node.isMesh&&node.visible)&&weightSprite;
    },fish);
    await streetButton(angler,'exit').click();
    await fishingPhase(angler,'idle');
    await peer(observer,()=>!window.__game.world.inspectFriends()[0]?.fishing);
    const after=await ledger(observer);
    assert.equal(after.balance,before.balance);
    assert.deepEqual(after.fishBasket,before.fishBasket);
    evidence.rounds.push({fishing:{fishId:fish.id,weightG:fish.weightG,observerBalance:after.balance}});
  }
  for(const page of [a,b])assert.deepEqual(await graphicsStatus(page),{error:0,lost:false});
  console.log('OK same-bank fishing in both directions: cast, rod bend, fight, trophy and rendered weight, unchanged observer balance and basket');

  await a.context().close();
  await b.waitForFunction(()=>window.__game.world.inspectFriends().length===0,null,{timeout:5000});
  assert.equal(room.getRoomCount(),1);
  await openFriends(b);
  await b.locator('#friends-leave').click();
  await b.locator('#friends-form').waitFor();
  assert.deepEqual(errors,[]);
  console.log('OK disconnect and leave cleanup');
} finally {
  const cleanup=await Promise.allSettled([
    ...browserServers.map(server=>server.close()),room?.close(),
    (async()=>{preview.kill();await previewExit;})(),
  ]);
  const ports=[Number(base?.port),room?.port,...browserServers.map(server=>Number(new URL(server.wsEndpoint()).port))].filter(Boolean);
  const listening=await Promise.all(ports.map(port=>new Promise(resolve=>{
    const socket=connect({host:'127.0.0.1',port});
    socket.once('connect',()=>{socket.destroy();resolve(port);});
    socket.once('error',()=>resolve(null));
  })));
  const pids=[preview.pid,...browserServers.map(server=>server.process().pid)];
  const running=pids.filter(pid=>{
    try{process.kill(pid,0);return true;}catch(error){if(error.code==='ESRCH')return false;throw error;}
  });
  evidence.cleanup={ports,pids,listening:listening.filter(Boolean),running};
  await save('mesh-and-wire-evidence.json',JSON.stringify(evidence,null,2));
  assert.deepEqual(cleanup.map(result=>result.status),cleanup.map(()=>'fulfilled'));
  assert.deepEqual(evidence.cleanup.listening,[]);
  assert.deepEqual(running,[]);
  console.log('OK closed HTTP, room and both Chromium processes: '+JSON.stringify(evidence.cleanup));
}
