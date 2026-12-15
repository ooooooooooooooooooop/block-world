import assert from 'node:assert/strict';
import test from 'node:test';
import {Group} from 'three';
import {makeBlockPerson} from '../src/character.mjs';
import {PRODUCTS} from '../src/economy-catalog.mjs';
import {createEconomyState,purchase,use} from '../src/economy-core.mjs';
import {createSourceModelKit} from '../src/source-model-sites.mjs';
import {createWorld} from '../src/world.mjs';

function confirmed(sku){
  return {ok:true,effects:[{...PRODUCTS[sku].effect,sku,target:'self'}]};
}

async function fixture(t){
  const drawing=new Proxy({}, {get:(target,key)=>target[key]??(()=>({addColorStop(){}}))});
  const oldDocument=globalThis.document;
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{globalThis.document=oldDocument;});
  const terrain={size:128,resolution:17,heights:Array(289).fill(10)};
  const manifest={schemaVersion:1,chunkSize:128,start:{x:47,z:124},chunks:{
    '0_0':{key:'0_0',ix:0,iz:0,terrain,roads:[
      {id:1,kind:'pedestrian',width:12,walkable:true,points:[[44,10,12],[44,10,127]]},
      {id:2,kind:'residential',width:12,walkable:true,points:[[74,10,12],[74,10,127]]},
    ]},
  }};
  const streetLifeCatalog={schemaVersion:1,spots:[{
    id:'test-tofu',kind:'tofu',interactionKind:'food-stinky-tofu',x:47,z:122,yaw:0,width:1,depth:.7,
    label:'test stall',estimated:true,source:'curated-street-life-estimate',evidenceNote:'Synthetic test fixture',surface:'way/1',
  }]};
  let rendered;
  const rendererFactory=()=>({
    shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
    state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
    getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
    render(scene){rendered=scene;},setRenderTarget(){},clearDepth(){},setPixelRatio(){},setSize(){},dispose(){},
  });
  const sourceModelFactory=options=>createSourceModelKit({...options,loadModels:async()=>({catalog:{models:[],sites:[]},dispose(){}})});
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:800,innerHeight:600}},width:800,height:600};
  const completed=[],sounds=[];
  const world=await createWorld({canvas,manifest,streetLifeCatalog,rendererFactory,sourceModelFactory,
    onStreetActivityComplete:event=>completed.push(event),onStreetToySound:sound=>sounds.push(sound)});
  t.after(world.dispose);
  const tick=seconds=>{
    const steps=Math.ceil(seconds/.075);
    for(let i=0;i<steps;i++)world.update(seconds/steps,{},false);
  };
  const render=()=>{world.render();return rendered;};
  return {world,tick,render,completed,sounds};
}

test('world submits no idle toy meshes; committed effects drive avatar and particle feedback',async t=>{
  const {world,tick,render,sounds}=await fixture(t);
  function count(scene){
    let meshes=0,lights=0;
    scene.traverseVisible(node=>{
      if(node.isMesh&&(!node.isInstancedMesh||node.count>0)){
        for(let owner=node;owner;owner=owner.parent){
          if(owner.name.startsWith('street-toy-')){meshes++;break;}
        }
      }
      if(node.isPointLight)lights++;
    });
    return {meshes,lights};
  }
  const idle=count(render());
  assert.equal(idle.meshes,0);
  assert.equal(world.applyStreetEconomyEffects({ok:false,effects:confirmed('confetti-cannon').effects}),false);
  const stock=purchase({...createEconomyState(),balance:20},{operationId:'purchase',sku:'confetti-cannon'});
  const result=use(stock.snapshot,{operationId:'use',sku:'confetti-cannon'});
  assert.equal(result.ok,true);
  const economyAfterUse=structuredClone(result.snapshot);
  assert.equal(world.applyStreetEconomyEffects(result),true);
  assert.ok(count(render()).meshes>0);
  assert.equal(count(render()).lights,idle.lights);
  assert.equal(world.getStreetToyState().particles.active,48);
  tick(.15);
  assert.deepEqual(result.snapshot,economyAfterUse);
  assert.equal(world.exitStreetPlay(),true);
  assert.deepEqual(world.getStreetPlayState().toys.particles,{active:0,free:160,draws:0});
  assert.equal(count(render()).meshes,0);
  assert.equal(world.applyStreetEconomyEffects(confirmed('novelty-horn')),true);
  assert.equal(world.applyStreetEconomyEffects(confirmed('novelty-horn')),false);
  assert.deepEqual(sounds,['novelty-horn']);
  assert.equal(world.restoreStreetToyEquipment({head:'bouncing-duck-hat',wrist:'glow-bracelet'}),true);
  world.setCameraMode('first');
  assert.equal(world.actStreetPlay('toy-hold','hot-milk-tea'),true);
  tick(.12);
  const camera=render().children.find(node=>node.isCamera);
  assert.ok(camera.getObjectByName('street-toy-hot-milk-tea'));
  world.setPhotoMode(true,{view:'selfie'});
  assert.equal(camera.getObjectByName('street-toy-hot-milk-tea'),undefined);
  assert.equal(world.getStreetToyState().particles.draws,0);
  assert.equal(world.actStreetPlay('toy-wave'),false);
  const avatar=render().getObjectByName('block-person-player');
  assert.ok(avatar.getObjectByName('street-toy-bouncing-duck-hat'));
  assert.ok(avatar.getObjectByName('street-toy-glow-bracelet'));
  world.setPhotoMode(false);
  assert.ok(camera.getObjectByName('street-toy-hot-milk-tea'));
  assert.equal(world.actStreetPlay('toy-wave'),true);
  assert.equal(world.actStreetPlay('toy-unequip','head'),true);
  assert.equal(avatar.getObjectByName('street-toy-bouncing-duck-hat'),undefined);
});

test('cycling stows the drink and clears particles while preserving equipped accessories',async t=>{
  const {world,render,tick}=await fixture(t);
  assert.equal(await world.restore({x:74,z:95,yaw:0}),true);
  world.setCameraMode('first');
  world.restoreStreetToyEquipment({head:'bouncing-duck-hat'});
  const purchaseResult=purchase({...createEconomyState(),balance:PRODUCTS['iced-drink'].price},
    {operationId:'purchase',sku:'iced-drink'});
  assert.equal(world.applyStreetEconomyEffects(purchaseResult),true);
  tick(.22);
  assert.ok(world.getStreetToyState().particles.active>0);
  world.requestBikeToggle();
  assert.equal(world.getState().mobility.mode,'ride');
  assert.equal(world.getStreetToyState().blocked,true);
  assert.equal(world.getStreetToyState().particles.draws,0);
  const scene=render(),camera=scene.children.find(node=>node.isCamera);
  assert.equal(camera.getObjectByName('street-toy-iced-drink'),undefined);
  assert.ok(scene.getObjectByName('block-person-player').getObjectByName('street-toy-bouncing-duck-hat'));
  world.requestBikeDismount();
  tick(.1);
  assert.equal(world.getState().mobility.mode,'walk');
  assert.equal(world.getStreetToyState().blocked,false);
  assert.ok(camera.getObjectByName('street-toy-iced-drink'));
});

test('stall and trick complete exactly once through the world activity callback',async t=>{
  const {world,tick,completed}=await fixture(t);
  assert.equal(world.getStreetPlayState().candidate?.id,'test-tofu');
  assert.equal(world.actStreetPlay('order-start'),true);
  const {order}=world.getStreetPlayState().order;
  for(const ingredient of order.requiredSelections)assert.equal(world.actStreetPlay('order-select',ingredient),true);
  assert.equal(world.actStreetPlay('order-plate').reason,'undercooked');
  tick(11.4);
  assert.equal(completed.length,0);
  assert.equal(world.actStreetPlay('order-plate').ok,true);
  assert.equal(world.getStreetPlayState().held.kind,'order');
  assert.equal(world.actStreetPlay('order-deliver').ok,true);
  assert.equal(world.actStreetPlay('order-deliver').ok,false);
  assert.equal(completed.length,1);
  assert.equal(completed[0].activityId,'street-stall-order');
  assert.equal(completed[0].outcome,'excellent');
  assert.equal(world.getStreetPlayState().held,null);

  assert.equal(world.actStreetPlay('trick-start'),true);
  const count=world.getStreetPlayState().trick.totalSteps;
  for(let i=0;i<count;i++){
    const {currentStep,elapsedSeconds}=world.getStreetPlayState().trick;
    tick(currentStep.idealTime-elapsedSeconds);
    assert.equal(world.actStreetPlay('trick-input',currentStep.action).ok,true);
  }
  tick(.2);
  assert.deepEqual(completed.map(item=>item.activityId),['street-stall-order','street-skill-challenge']);
  assert.equal(new Set(completed.map(item=>item.settlementId)).size,2);
});

test('a peer can reserve a stool and show a toy while the player sits for free',async t=>{
  const {world,render,completed}=await fixture(t);
  const first=world.getPlaceInteractionCandidate();
  assert.equal(first?.place.kind,'plastic-stool');
  const peer=makeBlockPerson(),shell=new Group();
  shell.position.set(first.anchor.x,first.anchor.y,first.anchor.z);
  shell.add(peer.root);
  world.attachFriends(({scene})=>{
    scene.add(shell);
    return {actors:()=>[{id:'test-peer',root:peer.root}],frame(){},inspect:()=>[],dispose:()=>shell.removeFromParent()};
  });
  assert.equal(world.setStreetPeerPresentation('test-peer',{equipment:{head:'funny-mask'},seatId:first.anchor.seatId}),true);
  assert.ok(peer.root.getObjectByName('street-toy-funny-mask'));
  assert.equal(world.actStreetPlay('sit',first.anchor.seatId),false);
  assert.equal(world.actStreetPlay('sit'),true);
  const {seat,seats}=world.getStreetPlayState();
  assert.notEqual(seat.seatId,first.anchor.seatId);
  assert.equal(seats.occupiedCount,2);
  assert.equal(render().getObjectByName('block-person-player').userData.pose,'seated');
  assert.equal(world.applyStreetPeerToyAction('test-peer',{action:'bubble',sku:'bubble-wand'}),true);
  assert.equal(world.getStreetToyState().particles.active,12);
  assert.equal(world.removeStreetPeerPresentation('test-peer'),true);
  assert.equal(peer.root.getObjectByName('street-toy-funny-mask'),undefined);
  world.update(.03,{forward:1},false);
  assert.equal(world.getStreetPlayState().seat,null);
  assert.equal(world.getStreetPlayState().seats.occupiedCount,0);
  assert.equal(completed.length,0);
});
