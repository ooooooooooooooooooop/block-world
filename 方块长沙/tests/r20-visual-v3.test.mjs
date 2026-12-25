import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {emitDocks} from '../src/r20-docks.mjs';

const read=path=>readFileSync(new URL(path,import.meta.url),'utf8');
const docks=JSON.parse(read('../data/street-life.json')).spots.filter(s=>s.kind.endsWith('-dock'));
const bike=docks.find(s=>s.kind==='bike-dock');
const scooters=docks.filter(s=>s.kind==='scooter-dock');
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);

function record(spot) {
  const boxes=[], wheels=[];
  emitDocks({
    spot:Object.freeze({...spot}),
    box(paint,u,h,v,w,t,d,{roll=0,tilt=0,glow=false,finish}={}) {
      assert.ok([u,h,v,w,t,d,roll].every(Number.isFinite));
      assert.ok(w>0 && t>0 && d>0);
      assert.equal(tilt,0);
      assert.equal(glow,false);
      assert.ok(['iron','dark','silver','brass','red','cream','mint'].includes(paint));
      const c=Math.abs(Math.cos(roll)),s=Math.abs(Math.sin(roll));
      boxes.push({paint,u,h,v,w,t,d,roll,finish,rx:(w*c+t*s)/2,ry:(w*s+t*c)/2,rz:d/2});
    },
    wheel(u,h,v,rim=false) {
      const r=rim ? .325 : .15;
      wheels.push({u,h,v,rim,rx:r,ry:r,rz:rim ? .025 : .045});
    },
  });
  return {boxes,wheels};
}

test('catalogue bays contain every rotated tube and grounded tyre inside the paint',()=>{
  assert.ok(bike && scooters.length);
  for (const spot of docks) {
    const {boxes,wheels}=record(spot);
    const pedal=spot.kind==='bike-dock', pitch=(spot.width-.09)/3;
    const half=pedal ? 1 : pitch/2;
    assert.equal(wheels.length,pedal ? 2 : 6);
    for (const wheel of wheels) {
      close(wheel.h-wheel.ry,0);
      assert.equal(wheel.rim,pedal);
    }
    for (const p of [...boxes,...wheels]) {
      const bay=pedal ? 0 : Math.round(p.u/pitch);
      assert.ok(Math.abs(bay)<=1);
      assert.ok(Math.abs(p.u-bay*pitch)+p.rx<=half-.0225,spot.id);
      assert.ok(Math.abs(p.v)+p.rz<=Math.min(.44,spot.depth/2)-.0225);
      assert.ok(p.h>=p.ry && p.h+p.ry<=(pedal ? 1.025 : .87));
    }
  }
});

test('wheel pairs centre on the host anchor after yaw, with no local double rotation',()=>{
  for (const dock of docks) {
    const local=record({...dock,yaw:0});
    for (const yaw of [dock.yaw,Math.PI/2,-.67]) {
      const rotated=record({...dock,yaw});
      assert.deepEqual(rotated,local);
      const {wheels}=rotated;
      const pitch=(dock.width-.09)/3;
      const centres=wheels.length===2 ? [0] : [-pitch,0,pitch];
      for (const centre of centres) {
        const pair=wheels.filter(p=>Math.abs(p.u-centre)<.55);
        assert.equal(pair.length,2);
        const [a,b]=pair;
        const u=(a.u+b.u)/2,v=(a.v+b.v)/2;
        close(dock.x+u*Math.cos(yaw)+v*Math.sin(yaw),dock.x+centre*Math.cos(yaw));
        close(dock.z-u*Math.sin(yaw)+v*Math.cos(yaw),dock.z-centre*Math.sin(yaw));
      }
    }
  }
});

test('pedal bike has open rims, radial spokes, thin frame, lock and U-shaped basket rails',()=>{
  const {boxes,wheels}=record(bike);
  for (const wheel of wheels) {
    const spokes=boxes.filter(p=>p.u===wheel.u && p.h===wheel.h && p.t<.02 && p.w>.54);
    assert.deepEqual(spokes.map(p=>p.roll),[0,Math.PI/2]);
  }
  assert.equal(boxes.filter(p=>p.paint==='brass' && p.t<.05).length,5);
  assert.ok(boxes.some(p=>p.u<0 && p.paint==='iron' && p.h>.5 && p.d>=.12));
  assert.ok(boxes.some(p=>p.u<0 && p.paint==='red' && p.h>.6));
  assert.ok(boxes.some(p=>p.u>.6 && p.h>.85 && p.d>.2));
  for (const side of [-1,1]) {
    assert.ok(boxes.some(p=>p.u>.4 && p.h>.85 && p.w>.3 && side*p.v>.12));
  }
  assert.ok(!boxes.some(p=>p.paint==='mint'));
});

test('each electric bay has a low step, thick battery, long saddle and passive reflector with clear bars',()=>{
  for (const spot of scooters) {
    const {boxes}=record(spot);
    const pitch=(spot.width-.09)/3;
    const bars=[];
    for (const x of [-pitch,0,pitch]) {
      const parts=boxes.filter(p=>Math.abs(p.u-x)<pitch/2);
      assert.ok(parts.some(p=>p.h+p.ry<.24 && p.d>.2 && p.w>.35));
      assert.ok(parts.some(p=>p.paint==='mint' && p.t>.3 && p.d>.2));
      assert.ok(parts.some(p=>p.paint==='dark' && p.w>.45 && p.h>.55));
      assert.ok(parts.some(p=>p.paint==='red' && p.u<x-.4 && p.finish==='metal'));
      const handles=parts.filter(p=>p.h>.8 && p.d>.4);
      assert.equal(handles.length,1);
      bars.push(handles[0]);
    }
    for (let i=1;i<bars.length;i++) {
      const a=bars[i-1],b=bars[i];
      assert.ok(b.u-b.rx-a.u-a.rx>1);
    }
  }
});

test('callback-only geometry adds no PointLight, scene imports or frame callbacks',()=>{
  assert.doesNotMatch(read('../src/r20-docks.mjs'),/PointLight|\bimport\b|requestAnimationFrame|setInterval/);
  assert.deepEqual(record({kind:'tea'}),{boxes:[],wheels:[]});
});
