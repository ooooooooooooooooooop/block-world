import test from 'node:test';
import assert from 'node:assert/strict';
import {rideDenialNotice} from '../src/world.mjs';
import {classifyRelativeDirection} from '../src/nearby-interaction.mjs';
import {setLocaleAsync} from '../src/i18n.mjs';

const fallback='请前往附近的停放点或车行';
const rack={vehicleKind:'shared-bike',distance:79.8,y:10,relativeDirection:'右前方'};

test('denial requests the physical vehicle’s shared counterpart on every turn',()=>{
  let yaw=0;
  const query=(radius,mode)=>{
    assert.equal(radius,250);
    assert.equal(mode,'shared-bike');
    return {...rack,relativeDirection:classifyRelativeDirection(1,-1,yaw)};
  };
  assert.equal(rideDenialNotice('bike',10,query),'共享单车停放点 · 右前方约 80 米');
  yaw=Math.PI;
  assert.equal(rideDenialNotice('bike',10,query),'共享单车停放点 · 身后约 80 米');
  assert.equal(rideDenialNotice('scooter',10,(_,mode)=>{
    assert.equal(mode,'shared-ebike');
    return {...rack,vehicleKind:mode,distance:250};
  }),'共享电单车停放点 · 右前方约 250 米');
});

test('unknown floor, other level, wrong kind, missing bearing and distant results stay generic',()=>{
  for(const change of [{y:undefined},{y:NaN},{y:12},{y:8},{vehicleKind:'shared-ebike'},
    {relativeDirection:''},{distance:0},{distance:NaN},{distance:Infinity},{distance:250.01}]){
    assert.equal(rideDenialNotice('bike',10,()=>({...rack,...change})),fallback);
  }
  assert.equal(rideDenialNotice('bike',10,()=>null),fallback);
  assert.equal(rideDenialNotice('bike',null,assert.fail),fallback);
  assert.equal(rideDenialNotice('car',10,assert.fail),fallback);
});

test('all generated bearings and both dock types localize without a scan or fare promise',async()=>{
  await setLocaleAsync('en');
  try{
    for(let i=0;i<8;i++){
      const relativeDirection=classifyRelativeDirection(0,-1,i*Math.PI/4);
      for(const kind of ['bike','scooter']){
        const text=rideDenialNotice(kind,10,(_,vehicleKind)=>({...rack,relativeDirection,vehicleKind}));
        assert.match(text,/^Shared (e-)?bike dock · [a-z ]+, about 80 m$/i);
      }
    }
  }finally{await setLocaleAsync('zh-CN');}
});
