import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import {OBB} from 'three/addons/math/OBB.js';
import {createScooterModel, SCOOTER_PART_IDS as PARTS} from '../src/scooter-model.mjs';
import {CHARACTER_BODY, CHARACTER_SCOOTER_CONTACTS, makeBlockPerson} from '../src/character.mjs';
import {createAmbienceGraph} from '../src/city-audio.mjs';
import {vehicleProfile} from '../src/scooter-contract.mjs';

const matrix = new THREE.Matrix4();
const vector = (x,y,z)=>new THREE.Vector3(x,y,z);
const point = (mesh,i,x=0,y=0,z=0)=>{
  mesh.getMatrixAt(i,matrix);
  return mesh.localToWorld(vector(x,y,z).applyMatrix4(matrix));
};
function treadBottom(mesh){
  let y=Infinity;
  for(let i=0;i<mesh.count;i++){
    for(const x of [-.5,.5])for(const z of [-.5,.5])for(const h of [-.5,.5]){
      y=Math.min(y,point(mesh,i,x,h,z).y);
    }
  }
  return y;
}
const near=(actual,expected,label)=>assert.ok(actual.distanceTo(expected)<1e-6,
  `${label}: ${actual.distanceTo(expected)} m`);
const profile=vehicleProfile('scooter');

test('6.692-head rider keeps rendered saddle, grips, footboard and tire contacts through scooter poses',t=>{
  const scooter=createScooterModel(), person=makeBlockPerson();
  t.after(scooter.dispose);
  assert.equal((CHARACTER_BODY.crownY/CHARACTER_BODY.headHeight).toFixed(3),'6.692');
  const scene=new THREE.Group();
  scene.add(scooter.root,person.root);
  const modelNode=name=>scene.getObjectByName(`scooter-${name}`);
  const {maxSteer,maxLean,maxPitchUp,maxPitchDown}=profile.pose;
  const poses=[
    {name:'front',heading:0},
    {name:'side',heading:Math.PI/2},
    {name:'left lock',steer:-maxSteer},
    {name:'right lock',steer:maxSteer},
    {name:'lean',steer:maxSteer,lean:maxLean},
    {name:'opposite lean',steer:-maxSteer,lean:-maxLean},
    {name:'wheelie',pitch:maxPitchUp,lean:-maxLean,steer:maxSteer},
    {name:'braking',pitch:-maxPitchDown},
    {name:'parked',parked:true},
  ];
  for(const {name,heading=.83,parked,...pose} of poses){
    for(const root of [scooter.root,person.root]){
      root.position.set(3,2,-5);
      root.rotation.y=heading;
    }
    scooter.update({distance:.16,...pose});
    if(parked)scooter.park();
    person.pose({mode:'scooter',...pose});
    const {hands,feet,seat}=person.getContactPoints();
    const {footboard,saddle}=CHARACTER_SCOOTER_CONTACTS;
    const body=modelNode('body'), fork=modelNode('front');
    near(seat,point(body,3,0,.5,(saddle[2]-.136)/.194),`${name} saddle`);
    for(let i=0;i<2;i++){
      const side=i?1:-1;
      near(hands[i],point(fork,10+4*i),`${name} hand ${i}`);
      near(feet[i],point(body,0,side*footboard[0]/.406,.5,(footboard[2]+.135)/.50),
        `${name} sole ${i}`);
      const thigh=person.legs[i].getObjectByName('trouser-leg');
      const {width,height,depth}=thigh.geometry.parameters;
      const upperLeg=new OBB(vector(0,0,0),vector(width/2,height/2,depth/2))
        .applyMatrix4(thigh.matrixWorld);
      for(const cushion of [2,3,4]){
        body.getMatrixAt(cushion,matrix);
        const seatBox=new OBB(vector(0,0,0),vector(.5,.5,.5))
          .applyMatrix4(matrix.premultiply(body.matrixWorld));
        assert.ok(!upperLeg.intersectsOBB(seatBox),`${name} thigh ${i} intersects seat ${cushion}`);
      }
    }
    const rear=treadBottom(modelNode('rear-tire')), front=treadBottom(modelNode('front-tire'));
    assert.ok(Math.abs(Math.min(rear,front)-2)<1e-6,`${name} support: ${rear}, ${front}`);
    if(name==='wheelie'){
      assert.ok(Math.abs(rear-2)<1e-6);
      assert.ok(front-rear>.75);
    }
    if(parked){
      assert.equal(scooter.root.children.length,0);
      assert.equal(modelNode('stand').visible,true);
      scooter.unpark();
      assert.equal(modelNode('stand').visible,false);
    }
  }
  person.pose({mode:'idle',dt:.01});
  for(const leg of person.legs)assert.equal(leg.rotation.x,0);
});

test('seven cosmetic changes reuse batches, support cargo and weather, and release resources once',()=>{
  const scooter=createScooterModel(), {root}=scooter;
  const mesh=name=>root.getObjectByName(`scooter-${name}`);
  const equip=parts=>scooter.setLoadout({modelId:'scooter',...parts});
  const objects=[],geometries=new Set(),materials=new Set();
  root.traverse(object=>{
    objects.push(object);
    assert.ok(!object.isPointLight);
    if(object.isMesh){
      assert.ok(object.isInstancedMesh);
      geometries.add(object.geometry);materials.add(object.material);
    }
  });
  const batches=objects.filter(object=>object.isInstancedMesh);
  const versions=batches.map(batch=>[batch.instanceMatrix.version,batch.instanceColor.version]);
  const resources=[...batches,...geometries,...materials];
  const disposals=new Map(resources.map(resource=>[resource,0]));
  for(const resource of resources) resource.addEventListener('dispose',()=>disposals.set(resource,disposals.get(resource)+1));
  const paint=mesh('paint').material.color, stock=paint.getHex(), hub=mesh('front-hub').instanceColor.array.slice();
  const variants={horn:'dual-horn',delivery:'delivery-box',utility:'utility-box',basket:'wicker-basket',wind:'plaid-cover'};
  for(let i=0;i<60;i++){
    equip({paint:PARTS.blue,horn:PARTS.horn,rear:PARTS.delivery,front:PARTS.basket,wind:PARTS.wind});
    assert.equal(paint.getHex(),0x2383af);
    for(const name of ['horn','delivery','basket','wind'])assert.equal(mesh(variants[name]).visible,true);
    assert.equal(mesh(variants.utility).visible,false);
    scooter.update({loaded:true,boxOpen:1,steer:.2,speed:11,dt:.016,wetness:1});
    assert.equal(mesh('basket-parcel').visible,true);
    assert.ok(mesh('delivery-box-lid').rotation.x<0);
    assert.ok(mesh('plaid-cover').rotation.x>0);
    assert.ok(mesh('plaid-fabric').material.roughness<.7);
    const wetColor=mesh('plaid-fabric').material.color.r;
    equip({paint:PARTS.red,rear:PARTS.utility});
    assert.equal(paint.getHex(),0xc73632);
    assert.equal(mesh(variants.delivery).visible,false);
    assert.equal(mesh(variants.utility).visible,true);
    scooter.update();
    assert.equal(mesh('basket-parcel').visible,false);
    assert.ok(mesh('plaid-fabric').material.color.r>wetColor);
    assert.equal(mesh('delivery-box-lid').rotation.x,0);
    equip({});
    assert.equal(paint.getHex(),stock);
    for(const batchName of Object.values(variants))assert.equal(mesh(batchName).visible,false);
  }
  assert.deepEqual(mesh('front-hub').instanceColor.array,hub);
  scooter.update();scooter.update({nightWeight:1});
  assert.deepEqual(batches.map(batch=>[batch.instanceMatrix.version,batch.instanceColor.version]),versions);
  const after=[];
  root.traverse(object=>after.push(object));
  assert.deepEqual(after,objects);
  assert.ok([...disposals.values()].every(count=>count===0));
  const scene=new THREE.Group();
  scene.add(root);
  scooter.park();
  scooter.dispose();scooter.dispose();scooter.update();equip({paint:PARTS.red});
  assert.equal(scene.children.length,0);
  assert.ok([...disposals.values()].every(count=>count===1));
});

function audioContext(){
  const nodes=[];
  const param=()=>({
    value:0,setTargetAtTime(v){this.value=v;},setValueAtTime(v){this.value=v;},
    linearRampToValueAtTime(v){this.value=v;},exponentialRampToValueAtTime(v){this.value=v;},cancelScheduledValues(){},
  });
  function node(kind){
    const resource={kind,gain:param(),frequency:param(),Q:param(),
      connect(target){this.target=target;return target;},disconnect(){this.target=null;},
      start(){this.started=true;},stop(at){this.stopped=at??true;},
    };
    nodes.push(resource);
    return resource;
  }
  return {nodes,currentTime:0,sampleRate:100,destination:{},
    createBuffer:(channels,length)=>({numberOfChannels:channels,length,getChannelData:()=>new Float32Array(length)}),
    createGain:()=>node('gain'),createBiquadFilter:()=>node('filter'),
    createBufferSource:()=>node('noise'),createOscillator:()=>node('oscillator')};
}

test('equipped horn, motor, wet brake and skid share ambience output and release their nodes',()=>{
  const context=audioContext(),graph=createAmbienceGraph(context,{soundscape:false,layers:{}});
  graph.setRunning(true);
  const base=graph.evidence().soundscape.nodes;
  const ride=(overrides={})=>graph.update({}, {ride:{kind:'scooter',speed:5,...overrides}});
  for(let i=0;i<20;i++){
    context.currentTime=i+1;
    const start=context.nodes.length;
    ride({speed:.1,throttle:1,horn:PARTS.horn});
    const [motor,motorGain]=context.nodes.slice(start);
    assert.equal(motor.kind,'oscillator');
    assert.ok(motorGain.gain.value>.04);
    ride({speed:5,throttle:0,horn:PARTS.horn});
    assert.ok(motorGain.gain.value<.01);
    const [noise,filter,gain]=context.nodes.slice(start+2);
    const dryFrequency=filter.frequency.value, dryGain=gain.gain.value;
    ride({wetness:1,brake:true,horn:PARTS.horn});
    assert.ok(filter.frequency.value>dryFrequency+1000);
    assert.ok(gain.gain.value>dryGain+.06);
    ride({stunt:'skid',slip:1,horn:PARTS.horn});
    assert.ok(filter.Q.value>2);
    assert.ok(gain.gain.value>dryGain+.08);
    assert.equal(graph.ringBikeBell(),true);
    assert.equal(graph.ringBikeBell(),false);
    const tones=context.nodes.slice(-2);
    assert.deepEqual(tones.map(tone=>[tone.frequency.value,tone.type]),[[410,'triangle'],[525,'triangle']]);
    assert.equal(motorGain.target.target.target,context.destination);
    assert.equal(tones[0].target.target.target,context.destination);
    if(i%2){
      tones.at(-1).onended();
      ride({speed:0,throttle:0});
      noise.onended();motor.onended();
    }else graph.silence();
    assert.equal(graph.evidence().soundscape.nodes,base);
    assert.ok(context.nodes.slice(start).every(node=>!node.target));
  }
  context.currentTime++;
  ride({throttle:1});
  assert.equal(graph.ringBikeBell({horn:null}),true);
  assert.deepEqual(context.nodes.slice(-2).map(tone=>tone.frequency.value),[1250,1900]);
  graph.dispose();
  assert.equal(graph.evidence().soundscape.nodes,0);
  assert.ok(context.nodes.every(node=>!node.target));
});
