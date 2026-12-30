import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import * as serverProtocol from '../server/room-protocol.mjs';
import {startRoomServer} from '../server/room-server.mjs';
import * as protocol from '../src/room-protocol.mjs';
import {createMultiplayerClient, STATE_INTERVAL_MS} from '../src/multiplayer-client.mjs';
import {createMultiplayerPeers, interpolatePeer} from '../src/multiplayer-peers.mjs';
import {CHARACTER_BIKE_CONTACTS, makeBlockPerson} from '../src/character.mjs';
import {applyCharacterV2Decorations, normalizeCharacterIdentityV2} from '../src/character-creator-v2.mjs';
import {decodePlayerAppearance} from '../src/player-appearance.mjs';

class Socket extends EventTarget {
  readyState = 0;
  bufferedAmount = 0;
  messages = [];
  constructor(url) {
    super();
    this.url = url;
    Socket.latest = this;
  }
  open() { this.readyState = 1; this.dispatchEvent(new Event('open')); }
  close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
  send(data) { this.messages.push(JSON.parse(data)); }
  receive(message) { this.dispatchEvent(new MessageEvent('message', {data: JSON.stringify({v:1,...message})})); }
}
const local = {x:2047,y:12,z:-1025,yaw:0,mode:'walk',heldItem:null};

test('uses the shared protocol and opens a socket only after explicit valid join', () => {
  for (const [key, value] of Object.entries(protocol)) assert.equal(serverProtocol[key], value, key);
  Socket.latest = null;
  const client = createMultiplayerClient({WebSocketType: Socket});
  client.update(() => assert.fail('sampled state before joining'));
  assert.equal(client.join({server:'',roomCode:'ROOM',name:'小林'}), false);
  assert.equal(Socket.latest, null);
  assert.equal(client.join({server:'ws://127.0.0.1:4174',roomCode:'room',name:'小林'}), true);
  Socket.latest.open();
  assert.deepEqual(Socket.latest.messages, [
    {v:1,type:'join',roomCode:'ROOM',name:'小林',avatar:'default',social:protocol.SOCIAL_CAPABILITY,
      ride:protocol.RIDE_CAPABILITY},
  ]);
  client.leave();
});

test('throttles snapshots, checks remote sequences and presets, and cleans up on leave and disconnect', () => {
  const events = [];
  const client = createMultiplayerClient({WebSocketType: Socket, now: () => 0,
    onPeer: (member,event) => events.push([member.peerId,event]),
    onDrop: id => events.push([id,'drop']), onClear: () => events.push('clear')});
  client.join({server:'ws://localhost',roomCode:'ROOM',name:'小林'});
  const socket = Socket.latest;
  socket.open();
  client.update(() => assert.fail('sampled before welcome'),0);
  socket.receive({type:'welcome',peerId:'self',roomCode:'ROOM',peers:[{peerId:'friend',name:'朋友',state:{...local,seq:4}}]});
  const reads = [];
  for (let i=0;i<=2*STATE_INTERVAL_MS;i+=10) client.update(() => {reads.push(i);return {...local,x:local.x+i};},i);
  assert.deepEqual(reads,[0,STATE_INTERVAL_MS,2*STATE_INTERVAL_MS]);
  assert.deepEqual(socket.messages.filter(m=>m.type==='state').map(m=>m.seq),[0,1,2]);
  socket.receive({type:'peer_state',peerId:'friend',...local,seq:3});
  socket.receive({type:'peer_bubble',peerId:'friend',presetId:'<script>'});
  socket.receive({type:'peer_bubble',peerId:'friend',presetId:'meal'});
  socket.receive({type:'peer_leave',peerId:'friend'});
  socket.close();
  assert.equal(client.status,'disconnected');
  assert.deepEqual(events,[['friend','state'],['friend','bubble'],['friend','drop'],'clear']);
  client.leave();
  assert.equal(client.status,'idle');
});

test('interpolates in global space across origin boundaries and shortest yaw arc', () => {
  const from = {x:2047,y:10,z:-1025,yaw:Math.PI-.1};
  const to = {x:2050,y:12,z:-1022,yaw:-Math.PI+.1};
  const mid = interpolatePeer({...from},to,.04);
  assert.ok(mid.x>from.x&&mid.x<to.x);
  assert.ok(mid.y>from.y&&mid.y<to.y);
  assert.ok(Math.abs(mid.yaw-from.yaw)<.2);
  assert.deepEqual(interpolatePeer(mid,{...to,x:8000},.04),{...to,x:8000});
});

test('sends fishing with the normal sampling interval and signals clear after an omitted snapshot', t => {
  const client = createMultiplayerClient({WebSocketType: Socket});
  t.after(client.leave);
  client.join({server:'ws://localhost',roomCode:'ROOM',name:'Host'});
  const socket = Socket.latest;
  socket.open();
  socket.receive({type:'welcome',peerId:'host',roomCode:'ROOM',peers:[]});
  const fishing = {phase:'casting', rodSku:'basic-rod', bend:.123456, tension:0, castProgress:.5,
    fishId:null, weightG:null};
  assert.equal(client.act('state', {...local, mode:'fish', seq:99, fishing}), false);
  client.update(() => ({...local, mode:'fish', fishing:{...fishing, balance:100}}), 0);
  client.update(() => assert.fail('sampled before interval'), STATE_INTERVAL_MS - 1);
  client.update(() => ({...local, mode:'fish', fishing:undefined}), STATE_INTERVAL_MS);
  client.update(() => local, 2 * STATE_INTERVAL_MS);
  assert.deepEqual(socket.messages.slice(1).map(({seq, fishing}) => [seq, fishing]), [
    [0,{...fishing, bend:.123}], [1,null], [2,null],
  ]);
});

test('clears omitted ride presentation and ignores stale horn events across a reconnect', t => {
  let at = 0;
  const events = [];
  const client = createMultiplayerClient({WebSocketType: Socket, now: () => at,
    onPeer: (member, event) => events.push({event, ride: member.state.ride})});
  t.after(client.leave);
  const request = {server: 'ws://localhost', roomCode: 'ROOM', name: 'Host'};
  const ride = {kind: 'scooter', stunt: 'skid', phase: .6, lean: .2};
  const peerId = 'guest';
  const bike = {...local, mode: 'bike'};
  function connect() {
    client.join(request);
    const socket = Socket.latest;
    socket.open();
    socket.receive({type: 'welcome', peerId: 'host', roomCode: 'ROOM', ride: protocol.RIDE_CAPABILITY,
      peers: [{peerId, name: 'Guest', ride: protocol.RIDE_CAPABILITY, state: {...bike, seq: 4, ride}}]});
    return socket;
  }
  const socket = connect();
  assert.equal(events[0].ride.stunt, 'none');
  client.update(() => ({...bike, ride}), at);
  at = STATE_INTERVAL_MS;
  client.update(() => bike, at);
  assert.deepEqual(socket.messages.slice(1).map(message => message.ride?.kind ?? message.ride), ['scooter', null]);
  socket.receive({type: 'peer_state', peerId, ...bike, seq: 5, ride});
  socket.receive({type: 'peer_ride_horn', peerId, seq: 2});
  socket.receive({type: 'peer_ride_horn', peerId, seq: 1});
  at += protocol.RIDE_SNAPSHOT_TTL_MS;
  socket.receive({type: 'peer_ride_horn', peerId, seq: 3});
  assert.equal(events.filter(({event}) => event === 'ride_horn').length, 1);
  socket.close();
  const fresh = connect();
  socket.receive({type: 'peer_ride_horn', peerId, seq: 3});
  fresh.receive({type: 'peer_ride_horn', peerId, seq: 0});
  assert.equal(events.filter(({event}) => event === 'ride_horn').length, 2);
});

test('keeps room appearance from either roster path and sends it only at join', t => {
  const received = [];
  const client = createMultiplayerClient({WebSocketType: Socket, onPeer: member => received.push(member)});
  t.after(() => client.leave());
  const request = {server:'ws://localhost',roomCode:'ROOM',name:'小林'};
  function join(avatar) {
    assert.equal(client.join({...request,avatar}), true);
    const socket = Socket.latest;
    socket.open();
    assert.equal(socket.messages[0].avatar, avatar);
    return socket;
  }
  const socket = join('p1-1211234');
  socket.receive({type:'welcome',peerId:'self',roomCode:'ROOM',peers:[
    {peerId:'earlier',name:'朋友甲',avatar:'p1-2121234',state:{...local,seq:7}},
    {peerId:'old',name:'朋友乙'},
  ]});
  socket.receive({type:'peer_join',peerId:'later',name:'朋友丙',avatar:'future-avatar'});
  assert.equal(received.length, 1);
  for (const peerId of ['old','later']) {
    socket.receive({type:'peer_state',peerId,...local,seq:0,y:null});
    socket.receive({type:'peer_state',peerId,...local,seq:0,avatar:'p1-0000000'});
  }
  assert.deepEqual(received.map(({peerId,avatar})=>[peerId,avatar]), [
    ['earlier','p1-2121234'], ['old','default'], ['later','future-avatar'],
  ]);
  client.update(() => ({...local,avatar:'p1-1211234'}), 0);
  assert.equal(Object.hasOwn(socket.messages[1], 'avatar'), false);
  socket.close();
  assert.equal(client.status, 'disconnected');
  join('p1-2121234');
});

function canvasFixture(t) {
  const original = globalThis.document;
  globalThis.document = {createElement: () => ({getContext: () => ({
    measureText: () => ({width:50}), fillRect(){}, strokeRect(){}, fillText(){},
  })})};
  t.after(() => {globalThis.document=original;});
}

function joinSocial(client, {social = protocol.SOCIAL_CAPABILITY, friendSocial = social} = {}) {
  assert.equal(client.join({server:'ws://localhost',roomCode:'ROOM',name:'Host'}), true);
  const socket = Socket.latest;
  socket.open();
  socket.receive({type:'welcome',peerId:'self',roomCode:'ROOM',social,peers:[
    {peerId:'friend',name:'Friend',social:friendSocial,state:{...local,seq:0}},
    {peerId:'legacy',name:'Legacy'},
  ]});
  return socket;
}

test('negotiates social actions while preserving legacy poses and state', t => {
  const client = createMultiplayerClient({WebSocketType: Socket});
  t.after(client.leave);
  const socket = joinSocial(client, {social:'future-social'});
  assert.equal(client.supportsSocial(), false);
  assert.equal(client.act('sit',{seatId:'wuyi-tea:stool:0'}), false);
  for (const poseId of protocol.POSE_IDS) assert.equal(client.act('pose',{poseId}), true);
  client.update(() => local);
  assert.deepEqual(socket.messages.slice(1,-1).map(message => message.poseId), protocol.POSE_IDS);
  assert.equal(socket.messages.at(-1).type, 'state');
});

test('tracks confirmed seats and clears occupancy after remote departure, offline and page unload', t => {
  const lifecycle = new EventTarget();
  const client = createMultiplayerClient({WebSocketType: Socket,lifecycle});
  t.after(client.leave);
  for (const event of ['offline','pagehide']) {
    const socket = joinSocial(client);
    assert.equal(client.act('sit',{seatId:'wuyi-tea:stool:0'}), true);
    assert.equal(client.getSeat(), null);
    socket.receive({type:'peer_sit',peerId:'self',seatId:'wuyi-tea:stool:0'});
    socket.receive({type:'peer_sit',peerId:'friend',seatId:'wuyi-tea:stool:1'});
    assert.equal(client.getSeat(),'wuyi-tea:stool:0');
    assert.equal(client.isSeatOccupied('wuyi-tea:stool:1'),true);
    assert.equal(client.isSeatOccupied('wuyi-tea:stool:0'),false);
    assert.equal(client.releaseSeat(),true);
    assert.deepEqual(socket.messages.at(-1),{v:1,type:'stand',seatId:'wuyi-tea:stool:0'});
    socket.receive({type:'peer_stand',peerId:'self',seatId:'wuyi-tea:stool:0'});
    assert.equal(client.getSeat(),null);
    socket.receive({type:'peer_sit',peerId:'self',seatId:'wuyi-tea:stool:2'});
    socket.receive({type:'peer_leave',peerId:'friend'});
    assert.equal(client.isSeatOccupied('wuyi-tea:stool:1'),false);
    lifecycle.dispatchEvent(new Event(event));
    assert.equal(socket.readyState,3);
    assert.equal(client.getSeat(),null);
    assert.equal(client.supportsSocial(),false);
  }
});

test('accepts or rejects drink invitations once and drops expired replies and injected fields', t => {
  let time = 0;
  const events = [], actions = [];
  const client = createMultiplayerClient({WebSocketType:Socket,now:()=>time,
    onSocial:event=>events.push(event),onPeer:(_member,event,_at,action)=>actions.push({event,action})});
  t.after(client.leave);
  const socket = joinSocial(client);
  const drinkId = 'iced-drink';
  const invite = {type:'drink_invite',peerId:'friend',drinkId,inviteSeq:1,balance:500,inventory:['funny-mask']};
  for (const accepted of [true,false]) {
    socket.receive({...invite,inviteSeq:Number(!accepted)+1});
    const {inviteSeq} = events.at(-1);
    const fields = {targetId:'friend',inviteSeq,accepted,balance:900};
    assert.equal(client.act('drink_reply',fields),true);
    assert.equal(client.act('drink_reply',fields),false);
    assert.deepEqual(socket.messages.at(-1),{v:1,type:'drink_reply',targetId:'friend',inviteSeq,accepted});
    const result = {...invite,type:'drink_result',targetId:'self',inviteSeq,accepted};
    const expected = {type:'drink_result',peerId:'friend',targetId:'self',drinkId,inviteSeq,accepted};
    socket.receive(result);
    socket.receive(result);
    assert.deepEqual(events.at(-1),expected);
    assert.equal(events.filter(event=>event.type==='drink_result'&&event.inviteSeq===inviteSeq).length,1);
  }
  socket.receive(invite);
  assert.equal(events.length,4);
  socket.receive({...invite,inviteSeq:3});
  time = protocol.GIFT_INVITE_MS;
  assert.equal(client.act('drink_reply',{targetId:'friend',inviteSeq:3,accepted:true}),false);
  assert.equal(client.act('drink_invite',{targetId:'legacy',drinkId}),false);
  assert.equal(client.act('drink_invite',{targetId:'friend',drinkId,balance:100}),true);
  assert.deepEqual(socket.messages.at(-1),{v:1,type:'drink_invite',targetId:'friend',drinkId,inviteSeq:0});
  socket.receive({type:'drink_result',peerId:'self',targetId:'friend',drinkId,inviteSeq:0,accepted:true,coins:90});
  assert.deepEqual(actions.at(-1),{event:'drink',action:{drinkId}});
  socket.receive({type:'peer_wear',peerId:'friend',productId:'funny-mask',balance:100,inventory:['funny-mask']});
  assert.deepEqual(actions.at(-1),{event:'wear',action:{v:1,type:'wear',productId:'funny-mask'}});
  socket.receive({type:'peer_toy',peerId:'friend',productId:'funny-mask',balance:100});
  socket.receive({type:'peer_toy',peerId:'friend',productId:'bubble-wand',extra:'雪'.repeat(400)});
  assert.equal(actions.at(-1).event,'wear');
  assert.deepEqual(events[0],{type:'drink_invite',peerId:'friend',drinkId,inviteSeq:1,expires:protocol.GIFT_INVITE_MS});
});

test('renders confirmed stool posing and temporary catalog visuals with zero point lights', t => {
  canvasFixture(t);
  const scene = new THREE.Scene();
  const peers = createMultiplayerPeers({scene,getLocale:()=>'zh-CN'});
  t.after(peers.clear);
  const member = {peerId:'friend',name:'Friend',state:local,seatId:'wuyi-tea:stool:0'};
  peers.receive(member,'state',0);
  peers.receive(member,'wear',1,{productId:'bouncing-duck-hat'});
  peers.receive(member,'toy',1,{productId:'bubble-wand'});
  peers.render(16,2048,-1024,2048,-1024);
  assert.equal(peers.inspect()[0].pose,'seated');
  assert.deepEqual(peers.inspect()[0].socialEffects,['bouncing-duck-hat','bubble-wand']);
  assert.ok(scene.getObjectByName('street-toy-bouncing-duck-hat'));
  assert.ok(scene.getObjectByName('street-toy-bubble').visible);
  scene.traverse(node=>assert.equal(Boolean(node.isPointLight),false));
  peers.receive(member,'drink',20,{drinkId:'iced-drink'});
  peers.render(32,2048,-1024,2048,-1024);
  assert.ok(scene.getObjectByName('street-toy-iced-drink'));
  member.seatId = null;
  peers.receive(member,'seat',34);
  peers.render(8010,2048,-1024,2048,-1024);
  assert.equal(peers.inspect()[0].pose,'idle');
  assert.deepEqual(peers.inspect()[0].socialEffects,[]);
  peers.clear();
  assert.equal(scene.children.length,0);
});

test('two clients negotiate a drink invite through the live room server', {timeout: 5000}, async t => {
  const room = await startRoomServer();
  t.after(room.close);
  const enter = async (name, hooks) => {
    const joined = Promise.withResolvers();
    const client = createMultiplayerClient({...hooks,onStatus:status=>{
      if (status === 'joined') joined.resolve();
    }});
    t.after(client.leave);
    assert.equal(client.join({server:room.url,roomCode:'ROOM',name}),true);
    await joined.promise;
    return client;
  };
  const guestSeen = Promise.withResolvers(), invitation = Promise.withResolvers();
  const hostResult = Promise.withResolvers(), guestResult = Promise.withResolvers();
  const drinkEffect = Promise.withResolvers();
  const host = await enter('Host',{
    onPeer:(member,event,_at,action)=>{
      if (event === 'state') guestSeen.resolve(member.peerId);
      if (event === 'drink') drinkEffect.resolve({peerId:member.peerId,...action});
    },
    onSocial:event=>hostResult.resolve(event),
  });
  const guest = await enter('Guest',{onSocial:event=>{
    if (event.type === 'drink_invite') invitation.resolve(event);
    else guestResult.resolve(event);
  }});
  guest.update(()=>local);
  const guestId = await guestSeen.promise;
  const drinkId = 'hot-milk-tea';
  assert.equal(host.act('drink_invite',{targetId:guestId,drinkId}),true);
  const received = await invitation.promise;
  const {inviteSeq,peerId} = received;
  assert.equal(received.drinkId,drinkId);
  assert.equal(guest.act('drink_reply',{targetId:peerId,inviteSeq,accepted:true}),true);
  const result = {type:'drink_result',peerId,targetId:guestId,inviteSeq,drinkId,accepted:true};
  assert.deepEqual(await hostResult.promise,result);
  assert.deepEqual(await guestResult.promise,result);
  assert.deepEqual(await drinkEffect.promise,{peerId:guestId,drinkId});
});

test('remote face meshes and props use the confirmed avatar and posed head anchor', t => {
  canvasFixture(t);
  const scene = new THREE.Scene();
  const peers = createMultiplayerPeers({scene, getLocale:()=>'zh-CN'});
  t.after(peers.clear);
  const describeFace = root => {
    const head = root.getObjectByName('head');
    return head.parent.children.filter(node => /^(eye-white|eye-pupil|mouth|head|hair-)/.test(node.name))
      .map(node=>[node.name,node.position.toArray(),node.scale.toArray(),node.material.color.getHex()]);
  };
  for (const [i,avatar] of ['p1-1211234','p1-2121234','default','future-avatar',undefined,'p1-9999999'].entries()) {
    const member = {peerId:'friend'+i,name:'朋友',avatar,state:null};
    peers.receive(member,'bubble',0,{presetId:'meal'});
    assert.equal(scene.children.length,i);
    member.state={...local,heldItem:'tofu-cup'};
    peers.receive(member,'state',0);
    peers.receive(member,'bubble',0,{presetId:'meal'});
    peers.render(16,2048,-2048,2048,-1024);
    const actual=peers.actors().at(-1).root;
    const expectedLook=normalizeCharacterIdentityV2(decodePlayerAppearance(avatar));
    const expected=makeBlockPerson({playerAppearance:expectedLook,appearance:{bag:0}});
    const expectedDecorations=applyCharacterV2Decorations(expected.root,expectedLook);
    assert.deepEqual(describeFace(actual),describeFace(expected.root));
    assert.equal(actual.getObjectByName('shirt-body').material.color.getHex(),expected.root.getObjectByName('shirt-body').material.color.getHex());
    const hand=actual.getObjectByName('street-life-hand');
    assert.equal(hand.userData.visual,'tofu-cup');
    assert.equal(hand.visible,true);
    const [plate,bubble]=actual.parent.children.filter(node=>node.isSprite);
    const {topY}=expected.getBodyAnchors();
    expectedDecorations.dispose();
    assert.ok(Math.abs(plate.position.y-topY-.31)<1e-6);
    member.state={...local,mode:'fish',heldItem:'fish-trophy'};
    peers.receive(member,'state',17);
    peers.render(18,2048,-2048,2048,-1024);
    assert.equal(hand.userData.visual,'fish-trophy');
    assert.equal(hand.visible,true);
    assert.equal(actual.userData.pose,'fish');
    peers.receive(member,'pose',20,{poseId:'raise-fish'});
    peers.render(32,2048,-2048,2048,-1024);
    assert.equal(hand.userData.visual,'fish-trophy');
    assert.equal(hand.visible,true);
    member.state={...local,mode:'bike',yaw:Math.PI/2};
    peers.receive(member,'state',40);
    peers.render(200,2048,-2048,2048,-1024);
    assert.equal(hand.visible,false);
    const bike=actual.parent.getObjectByName('shared-bike');
    const expectedHead=expected.root.getObjectByName('head').parent;
    expected.root.updateMatrixWorld(true);
    const localTopY=expectedHead.worldToLocal(expected.root.localToWorld(new THREE.Vector3(0,topY,0))).y;
    const head=actual.getObjectByName('head').parent;
    const crown=head.localToWorld(new THREE.Vector3(0,localTopY,0));
    assert.ok(bike.visible);
    assert.ok(Math.abs(plate.getWorldPosition(new THREE.Vector3()).y-crown.y-.31)<1e-6);
    assert.ok(Math.abs(bubble.getWorldPosition(new THREE.Vector3()).y-crown.y-.74)<1e-6);
    assert.ok(Math.abs(plate.getWorldPosition(new THREE.Vector3()).y-crown.y-.31)<1e-6);
    const hands=[];
    actual.traverse(node=>{if(node.name==='hand')hands.push(node.parent);});
    assert.equal(hands.length,2);
    for (const [index,palm] of hands.entries()) {
      const grip=bike.localToWorld(new THREE.Vector3((index?1:-1)*CHARACTER_BIKE_CONTACTS.gripX,CHARACTER_BIKE_CONTACTS.gripY,CHARACTER_BIKE_CONTACTS.steeringPivotZ+CHARACTER_BIKE_CONTACTS.gripZ));
      assert.ok(palm.getWorldPosition(new THREE.Vector3()).distanceTo(grip)<.01);
    }
  }
});

test('releases rendered meshes, labels and bicycle resources on peer removal', t => {
  canvasFixture(t);
  const scene = new THREE.Scene(), worldTexture = new THREE.Texture();
  worldTexture.userData.repeatMetres=1;
  const peers = createMultiplayerPeers({scene, surfaces:{texture:() => worldTexture}, getLocale:()=>'zh-CN'});
  const member = {peerId:'friend',name:'朋友',state:{...local,mode:'bike'}};
  peers.receive(member,'state',0);
  peers.receive(member,'bubble',0,{presetId:'meal'});
  peers.render(16,2048,-2048,2048,-1024);
  assert.deepEqual(peers.inspect()[0].local,[-1,12,1023]);
  peers.render(32,1024,-1024,2048,-1024);
  assert.deepEqual(peers.inspect()[0].local,[1023,12,-1]);
  const disposals = [];
  const resources = new Set();
  scene.traverse(node=>{
    if(node.isInstancedMesh)resources.add(node);
    if(node.isMesh)resources.add(node.geometry);
    if(node.material)resources.add(node.material);
    if(node.isSprite)resources.add(node.material.map);
    assert.equal(Boolean(node.isPointLight),false);
  });
  for(const resource of resources)resource.addEventListener('dispose',()=>disposals.push(resource));
  worldTexture.addEventListener('dispose',()=>assert.fail('disposed the world palette'));
  peers.remove('friend');
  assert.deepEqual(scene.children,[]);
  assert.deepEqual(peers.inspect(),[]);
  assert.equal(disposals.length,resources.size);
});
