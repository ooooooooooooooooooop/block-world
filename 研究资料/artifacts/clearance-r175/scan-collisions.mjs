// Baseline sweep for ranked road pairs before selecting the single compile target.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {ACTOR_BODY} from '../../../方块长沙/src/actor-motion.mjs';
import {sampleTerrain,segmentHitsFurniture} from '../../../方块长沙/src/world.mjs';
import {greenwayUnderpassFixture} from '../../../方块长沙/tests/helpers/greenway-underpass.mjs';

const root=process.argv[2];
const read=name=>JSON.parse(readFileSync(root?resolve(root,name):new URL(`../../../方块长沙/data/${name}`,import.meta.url)));
const doc=read('bridge-elevations.json');
for(const [key,upper,lower] of [
  ['-9_7',967692235,1286143302],['-9_7',967692234,1286143303],
  ['6_6',275647865,390097097],['6_6',391481396,390097097],
  ['-8_1',660919562,1304083518],['-8_1',1221557649,1304083518],
  ['-7_-2',404209113,1395683992],['-5_1',390184370,390184372],
  ['-5_0',390184379,390184378],['-7_7',1014491360,1014491357],
]){
  const disposers=[],e=greenwayUnderpassFixture({after:f=>disposers.push(f)},read(`chunks/${key}.json`),new Set([String(upper),String(lower)]));
  const r=e.roads.find(r=>r.id===String(lower)),deck=e.roads.find(r=>r.id===String(upper));
  if(!r?.groundConforming||!deck){console.log({upper,lower,unavailable:true});disposers.forEach(f=>f());continue;}
  const band=r.crossSection.bands.find(b=>['walkway','carriageway'].includes(b.role));
  const stations=doc.constraints.filter(q=>!q.passed&&q.upper===upper&&q.lower===lower).map(q=>q.lowerStation);
  const lo=Math.min(...stations)-8,hi=Math.max(...stations)+8;
  const ground=(x,z)=>sampleTerrain(e,x,z)+band.y;
  const point=(i,off)=>{const p=r.points[i],f=r.frames[i];return {x:p.x+f[0]*off,z:p.z+f[1]*off};};
  let blocked=0,total=0;
  for(let i=1;i<r.points.length;i++){
    if(r.stations[i]<lo||r.stations[i-1]>hi)continue;
    for(let j=0;j<=10;j++){
      const off=band.min+(band.max-band.min)*j/10,a=point(i-1,off),b=point(i,off);
      for(const [p,q] of [[a,b],[b,a]]){total++;blocked+=Number(segmentHitsFurniture(e,p,q,ground,ACTOR_BODY));}
    }
  }
  console.log({upper,lower,blocked,total});
  disposers.forEach(f=>f());
}
