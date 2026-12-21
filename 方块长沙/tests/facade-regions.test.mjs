import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {createBuildingGeometry,partitionFacadeBands,facadeRegionFrame} from '../src/building-facade.mjs';
import {createBuildingVolumeSet} from '../src/building-volumes.mjs';
import {wuyiFacadeRegions} from '../src/wuyi-facades.mjs';
import {WUYI} from '../src/wuyi-data.mjs';
import {heiwadoCurvedFootprint} from '../src/wuyi-site.mjs';
import {IFS_MASSING} from '../src/wuyi-massing.mjs';
import {IFS_LEVELS} from '../src/wuyi-levels.mjs';

const area=g=>{const p=g.attributes.position,idx=g.index,n=idx?idx.count:p.count;let total=0;for(let i=0;i<n;i+=3){const a=new THREE.Vector3().fromBufferAttribute(p,idx?idx.getX(i):i),b=new THREE.Vector3().fromBufferAttribute(p,idx?idx.getX(i+1):i+1),c=new THREE.Vector3().fromBufferAttribute(p,idx?idx.getX(i+2):i+2);total+=b.sub(a).cross(c.sub(a)).length()/2;}return total;};
const near=(a,b,t=.001)=>assert.ok(Math.abs(a-b)<t,`${a} != ${b}`);
const bands=[{id:'base',minHeight:0,maxHeight:10,material:'stone',repeatWidth:4,repeatHeight:3}];
const region={id:'window',a:[0,0],b:[8,0],normal:[0,1],minAlong:2,maxAlong:6,minHeight:2,maxHeight:6,material:'glass'};
const dispose=s=>{const seen=new Set();s.traverse(o=>{if(o.geometry&&!seen.has(o.geometry)){seen.add(o.geometry);o.geometry.dispose();}});};

test('two-axis clipping preserves indexed UV, RGBA and atlas channels, triangle area and source bytes',()=>{
 const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute([0,0,0,8,8,0,0,8,0],3));g.setIndex([0,1,2]);g.computeVertexNormals();
 g.setAttribute('uv',new THREE.Float32BufferAttribute([0,0,1,1,0,1],2));g.setAttribute('color',new THREE.Float32BufferAttribute([0,.3,.4,0,1,.3,.4,1,0,.3,.4,1],4));g.setAttribute('facadeTile',new THREE.Float32BufferAttribute([7,7,7],1));
 const original=JSON.stringify(g.toJSON()),parts=partitionFacadeBands(g,bands,{regions:[region]});
 near(parts.reduce((n,p)=>n+area(p.geometry),0),32);near(area(parts.find(p=>p.band.id==='window').geometry),8);
 for(const p of parts){const {position:v,uv,color,facadeTile}=p.geometry.attributes;for(let i=0;i<v.count;i++){near(uv.getX(i),v.getX(i)/8);near(uv.getY(i),v.getY(i)/8);near(color.getX(i),v.getX(i)/8);near(color.getW(i),v.getY(i)/8);near(facadeTile.getX(i),7);}p.geometry.dispose();}
 assert.equal(JSON.stringify(g.toJSON()),original);g.dispose();
});

test('reversing the region edge preserves its physical extent and opposite-facing planes stay untouched',()=>{
 const g=new THREE.PlaneGeometry(8,8).translate(4,4,0),r={...region,minHeight:0,maxHeight:8};
 const a=partitionFacadeBands(g,bands,{regions:[r]}),b=partitionFacadeBands(g,bands,{regions:[{...r,a:r.b,b:r.a,minAlong:2,maxAlong:6}]}),other=partitionFacadeBands(g,bands,{regions:[{...r,normal:[0,-1]}]});
 near(area(a.find(p=>p.band.id==='window').geometry),32);near(area(b.find(p=>p.band.id==='window').geometry),32);
 assert.ok(!other.some(p=>p.band.surfaceRegion));for(const list of[a,b,other])for(const p of list)p.geometry.dispose();g.dispose();
});

test('concave and courtyard geometry retains caps and open holes after selecting a rotated exterior region',()=>{
 const turn=r=>r.map(([x,z])=>[200+x*.8-z*.6,100+x*.6+z*.8]);
 const polygon=turn([[0,0],[12,0],[12,4],[9,4],[9,12],[0,12]]),hole=turn([[2,2],[2,4],[4,4],[4,2]]),entry={originX:192,originZ:96};
 const g=createBuildingGeometry({polygon,holes:[hole]},entry,{heightMeters:10}).geometry;
 const r={...region,a:[8,4],b:[17.6,11.2],normal:[.6,-.8],minAlong:1,maxAlong:11,minHeight:2,maxHeight:8};
 const parts=partitionFacadeBands(g,bands,{regions:[r]});near(parts.reduce((n,p)=>n+area(p.geometry),0),area(g),.02);
 const roof=parts.find(p=>p.band.id==='roof').geometry,mesh=new THREE.Mesh(roof,new THREE.MeshBasicMaterial({side:THREE.DoubleSide}));mesh.updateMatrixWorld();
 const [x,z]=turn([[3,3]])[0];assert.equal(new THREE.Raycaster(new THREE.Vector3(x-192,20,z-96),new THREE.Vector3(0,-1,0)).intersectObject(mesh).length,0);
 for(const p of parts)p.geometry.dispose();mesh.material.dispose();g.dispose();
});

test('overlapping, degenerate, uncovered and duplicate regions fail before a partial surface is returned',()=>{
 const g=new THREE.PlaneGeometry(8,8).translate(4,4,0);
 for(const regions of[[region,{...region,id:'overlap',a:[8,0],b:[0,0]}],[region,{...region}], [{...region,maxAlong:9}], [{...region,minHeight:NaN}],[{...region,maxHeight:11}],[{...region,id:'roof'}]])assert.throws(()=>partitionFacadeBands(g,bands,{regions}),/region/i);
 assert.throws(()=>facadeRegionFrame({...region,a:[0,0],b:[0,0]}),RangeError);assert.throws(()=>facadeRegionFrame({...region,normal:[1,1]}),RangeError);g.dispose();
});

function reliefFixture(rotate=false){
 const turn=r=>rotate?r.map(([x,z])=>[200+x*.8-z*.6,100+x*.6+z*.8]):r;
 const lower=turn([[0,0],[4,0],[4,3],[8,3],[8,0],[12,0],[12,10],[0,10]]),upper=turn([[0,0],[12,0],[12,10],[0,10]]),entry=rotate?{originX:192,originZ:96}:{originX:0,originZ:0};
 const material=new THREE.MeshBasicMaterial({side:THREE.DoubleSide}),materials={stone:material,glass:material,pavement:material,metal:material};
 const a=turn([[0,0]])[0],b=turn([[12,0]])[0],r={...region,a:[a[0]-entry.originX,a[1]-entry.originZ],b:[b[0]-entry.originX,b[1]-entry.originZ],normal:rotate?[.6,-.8]:[0,-1],minAlong:0,maxAlong:12,minHeight:0,maxHeight:10,
  relief:{vertical:{material:'metal',spacing:4,width:.1,depth:.25},horizontal:{material:'metal',spacing:4,width:.1,depth:.2},slots:{material:'metal',spacing:4,width:1.8,height:.15,depth:.07,rows:[2,6]}}};
 const building={id:'relief-door',polygon:upper},volumes=[{id:'lower',polygon:lower,minHeight:0,maxHeight:4},{id:'upper',polygon:upper,minHeight:4,maxHeight:10}],args={building,entry,heightMeters:10,levels:3,baseElevation:123,volumes,bands,materials};
 return {args,r,material,entry};
}
test('physical relief preserves door voids and joins real wall intervals across stacked volume seams',()=>{
 for(const rotate of[false,true]){const f=reliefFixture(rotate),original=JSON.stringify(f.args.building),set=createBuildingVolumeSet({...f.args,facadeRegions:[f.r]}),plain=createBuildingVolumeSet(f.args);set.updateMatrixWorld(true);
  try{
   assert.deepEqual(set.userData.collisionFootprints,plain.userData.collisionFootprints);assert.equal(JSON.stringify(f.args.building),original);
   const parts=[];set.traverse(o=>{if(o.userData.facadeRelief)parts.push(o.userData.facadeRelief);});
   const vertical=parts.filter(p=>p.kind==='vertical');assert.equal(vertical.length,3);
   const middle=vertical.find(p=>Math.abs((p.minAlong+p.maxAlong)/2-6)<.01);near(middle.minHeight,4);near(middle.maxHeight,10);
   const left=vertical.find(p=>Math.abs((p.minAlong+p.maxAlong)/2-2)<.01);near(left.minHeight,0);near(left.maxHeight,10);
   const low=parts.filter(p=>p.kind==='horizontal'&&p.minHeight<3);assert.equal(low.length,2);assert.ok(low.every(p=>p.maxAlong<=4.001||p.minAlong>=7.999));
   const slots=parts.filter(p=>p.kind==='slots');assert.equal(slots.length,5);assert.ok(slots.filter(p=>p.minHeight<4).every(p=>p.maxAlong<4||p.minAlong>8));
   const frame=facadeRegionFrame(f.r),origin=new THREE.Vector3(frame.a[0]+frame.tx*6+frame.nx*2,125,frame.a[1]+frame.tz*6+frame.nz*2),ray=new THREE.Raycaster(origin,new THREE.Vector3(-frame.nx,0,-frame.nz));
   assert.ok(ray.intersectObject(set,true)[0].distance>4.8);
   const surface=s=>s.children.filter(o=>o.name.startsWith('facade-band-')).reduce((n,o)=>n+area(o.geometry),0);near(surface(set),surface(plain),.02);
  }finally{dispose(set);dispose(plain);f.material.dispose();}
 }
});

test('fixed cornice borders do not generate repeats and missing or excessive relief definitions fail',()=>{
 const f=reliefFixture(),r={...f.r,relief:{horizontal:{material:'metal',repeat:false,borders:true,width:.1,depth:.2}}},set=createBuildingVolumeSet({...f.args,facadeRegions:[r]});
 assert.equal(set.userData.facadeRelief[0].counts.horizontal,3);dispose(set);
 for(const changes of[{material:'missing'},{relief:{vertical:{material:'missing',spacing:4,width:.1,depth:.2}}},{relief:{vertical:{material:'metal',spacing:.0001,width:.00001,depth:.2}}},{relief:{slots:{material:'metal',spacing:4,width:2,height:1,depth:.2,rows:[0]}}}])assert.throws(()=>createBuildingVolumeSet({...f.args,facadeRegions:[{...f.r,...changes}]}),/facade/i);
 f.material.dispose();
});

test('photographic profiles bind to explicit IFS source sides and the second curved mall consumer',()=>{
 const entry={originX:-3072,originZ:0},ifs=WUYI.features['527545435'],original=JSON.stringify(ifs),regions=wuyiFacadeRegions({id:'527545435',polygon:ifs.polygon,entry,heightMeters:IFS_LEVELS.topMeters});
 assert.equal(new Set(regions.map(r=>r.referenceProfile)).size,4);assert.ok(regions.every(r=>r.dimensionsEstimated));assert.equal(JSON.stringify(ifs),original);
 const ps=heiwadoCurvedFootprint(WUYI.features['52072595'].polygon),curved=wuyiFacadeRegions({id:'52072595',polygon:ps,entry,heightMeters:40});
 assert.ok(curved.length>30);assert.ok(curved.every(r=>r.maxHeight===40&&Math.abs(r.minHeight-39.64)<.001));
 assert.throws(()=>wuyiFacadeRegions({id:'527545435',polygon:[[0,0],[10,0],[10,10],[0,10]],entry,heightMeters:IFS_LEVELS.topMeters}),/edge changed/);
 assert.throws(()=>wuyiFacadeRegions({id:'527545435',polygon:ifs.polygon,entry,heightMeters:60}),/level schedule/);
});

test('a region restricted to one owning volume cannot repaint or decorate other levels',()=>{
 const f=reliefFixture(),set=createBuildingVolumeSet({...f.args,facadeRegions:[{...f.r,volumeIds:['upper']}]});
 try{const selected=[];set.traverse(o=>{if(o.geometry?.userData.facadeRegion){o.geometry.computeBoundingBox();selected.push(o.geometry.boundingBox.min.y);}if(o.isMesh&&o.userData.facadeRelief)assert.ok(o.userData.facadeRelief.minHeight>=4);});assert.ok(selected.length&&selected.every(y=>y>=4));}
 finally{dispose(set);}
 for(const volumeIds of['upper',[],['not-a-volume']])assert.throws(()=>createBuildingVolumeSet({...f.args,facadeRegions:[{...f.r,volumeIds}]}),/volume binding/);f.material.dispose();
});

test('authored inset west walls inherit the same profile on their actual planes under either source winding',()=>{
 const entry={originX:-3072,originZ:0},polygon=WUYI.features['527545435'].polygon,volumes=[...IFS_MASSING.upperSolids,...IFS_MASSING.roofSolids];
 const resolve=polygon=>wuyiFacadeRegions({id:'527545435',polygon,entry,heightMeters:IFS_LEVELS.topMeters,volumes}).filter(r=>r.volumeIds);
 const a=resolve(polygon),b=resolve([...polygon].reverse());assert.ok(a.some(r=>r.volumeIds.includes('upper-southwest-0')));assert.ok(a.some(r=>r.volumeIds.includes('roof-room-6')));
 assert.deepEqual(a.map(r=>r.id),b.map(r=>r.id));assert.ok(a.every(r=>r.volumeIds.length===1&&r.referenceProfile==='west-shield'));
});
