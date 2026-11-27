import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import {roadJointPatches} from '../src/road-sections.mjs';
import {sampleTerrain,segmentHitsFurniture} from '../src/world.mjs';
import {urbanR179Recovered,urbanR177Recovered,greenwayUnderpassFixture,malanshanParkRecovered} from './helpers/greenway-underpass.mjs';

const read=name=>JSON.parse(readFileSync(new URL(`../data/${name}`,import.meta.url)));
const {constraints}=read('bridge-elevations.json');
const crossings=[
  {tile:'1_-3',deck:1042529053,lower:1042529036,samples:4},
  {tile:'1_-3',deck:1042529055,lower:1362860840,samples:4},
  {tile:'2_-4',deck:1042529057,lower:1012354320,samples:5},
  {tile:'2_-4',deck:1042529057,lower:1012354328,samples:5},
  {tile:'2_-4',deck:1042529059,lower:1362860853,samples:4},
];
const sha=value=>createHash('sha256').update(value).digest('hex');

test('R176 recovers exactly 22 Malanshan samples and preserves all 16066 R175 passes',()=>{
  const fields=['upper','lower','x','z','station','lowerStation','clearance'];
  const identity=Buffer.alloc(constraints.length*fields.length*8),preserved=[];
  const sampleCounts=new Map(crossings.map(c=>[`${c.deck}/${c.lower}`,0]));
  for(const [i,row] of constraints.entries()){
    fields.forEach((k,j)=>identity.writeDoubleLE(row[k],(i*fields.length+j)*8));
    const pair=`${row.upper}/${row.lower}`;
    assert.equal(sampleCounts.has(pair),malanshanParkRecovered.has(i),`sample ${i}`);
    if(sampleCounts.has(pair)){
      sampleCounts.set(pair,sampleCounts.get(pair)+1);
      assert.ok(row.passed&&row.adoptedDeckY>=row.requiredDeckY-1e-6,`sample ${i}`);
    }else if(row.passed&&!urbanR179Recovered.has(i)&&!urbanR177Recovered.has(i))preserved.push(i);
  }
  for(const c of crossings)assert.equal(sampleCounts.get(`${c.deck}/${c.lower}`),c.samples);
  assert.equal(preserved.length,16066);
  assert.equal(sha(identity),'93a990b6fe8963e09a7598262650542e161fa98995e8ef9da8b1428716469c6e');
  assert.equal(sha(preserved.join('\n')),'0cd643e23c9244a9bb1582cce1802dceecb6ee06999864bea03bd0f709108110');
});

for(const {tile,deck,lower} of crossings){
  test(`the production body clears Malanshan ${deck}/${lower} in both directions`,t=>{
    assert.deepEqual(ACTOR_BODY,{radius:.5,height:1.96,gap:.05});
    const e=greenwayUnderpassFixture(t,read(`chunks/${tile}.json`),new Set([deck,lower].map(String)));
    const road=e.roads.find(r=>r.id===String(lower));
    assert.ok(road.groundConforming&&e.furniture.some(o=>o.spaceId===String(deck)));
    const stations=constraints.filter(r=>r.upper===deck&&r.lower===lower).map(r=>r.lowerStation);
    const lo=Math.min(...stations)-8,hi=Math.max(...stations)+8;
    let total=0;
    for(const band of road.crossSection.bands.filter(b=>['walkway','carriageway'].includes(b.role))){
      const ground=(x,z)=>sampleTerrain(e,x,z)+band.y;
      const point=(i,offset)=>{
        const p=road.points[i],f=road.frames[i],x=p.x+f[0]*offset,z=p.z+f[1]*offset;
        return {x,y:ground(x,z),z};
      };
      for(let i=1;i<road.points.length;i++){
        if(road.stations[i]<lo||road.stations[i-1]>hi)continue;
        for(let j=0;j<=10;j++){
          const offset=band.min+(band.max-band.min)*j/10,a=point(i-1,offset),b=point(i,offset);
          for(const [from,to] of [[a,b],[b,a]]){
            assert.equal(segmentHitsFurniture(e,from,to,ground,ACTOR_BODY),false,`segment ${i}, offset ${offset}`);
            total++;
          }
        }
      }
    }
    assert.equal(total,44);
  });
}

test('the Malanshan bridge chain preserves native locations, approach joins and outer anchors',t=>{
  const joints=[
    ['1_-3',1042529053,1042529052,9596546214,1531.49,-2910.99],
    ['1_-3',1042529053,1042529054,9596546215,1593,-2918.74],
    ['1_-3',1042529055,1042529054,9596546222,1820.1,-2938.45],
    ['1_-3',1042529055,1042529056,9596546224,1888.71,-2974.19],
    ['2_-4',1042529057,1042529056,9596546239,2180.2,-3295.7],
    ['2_-4',1042529057,1042529058,9596546240,2226.2,-3354.96],
    ['2_-4',1042529059,1042529058,9596546246,2225.41,-3421.44],
    ['2_-4',1042529059,1042529060,9596546247,2264.57,-3473.47],
  ];
  const anchors=[
    ['1_-3',1042529052,9596546203,{x:1504.52,y:35.06,z:-2844.39}],
    ['2_-4',1042529060,9596546256,{x:2474.59,y:30.15,z:-3589.48}],
  ];
  function nodePoint(e,id,node){
    const road=e.roads.find(r=>r.id===String(id)),i=road.nativeNodeIds.indexOf(node);
    assert.ok(i>=0,`native node ${node}`);
    return road.points[i];
  }
  for(const tile of ['1_-3','2_-4']){
    const local=joints.filter(j=>j[0]===tile);
    const e=greenwayUnderpassFixture(t,read(`chunks/${tile}.json`),
      new Set(local.flatMap(([,deck,approach])=>[deck,approach]).map(String)));
    const patches=roadJointPatches(e.roads,e,sampleTerrain);
    t.after(()=>patches.forEach(p=>p.geometry.dispose()));
    for(const [,deck,approach,node,x,z] of local){
      assert.ok(patches.some(p=>p.nativeNodeId===node&&p.roads.includes(String(deck))&&p.roads.includes(String(approach))),
        `approach joint ${node}`);
      const point=nodePoint(e,deck,node);
      assert.deepEqual(point,nodePoint(e,approach,node));
      assert.deepEqual([point.x,point.z],[x,z]);
    }
    for(const [,approach,node,point] of anchors.filter(a=>a[0]===tile)){
      assert.deepEqual(nodePoint(e,approach,node),point);
    }
  }
});
