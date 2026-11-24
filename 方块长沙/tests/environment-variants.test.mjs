import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {ENVIRONMENT_PROFILES,ENVIRONMENT_VARIANTS,resolveEnvironmentObject,environmentParts,environmentCrownRadius,environmentColliders,createEnvironmentKit,validateEnvironmentCatalog} from '../src/environment-objects.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
const near=(a,b,e=1e-6)=>assert.ok(Math.abs(a-b)<e,`${a} vs ${b}`),row=(variant,extra={})=>({id:'tree:estimate',kind:'tree',profile:'plaza-tree',x:-2848,z:43,y:20,variant,...extra});
const catalogue=JSON.parse(readFileSync('data/environment-objects.json','utf8')),manifest=JSON.parse(readFileSync('data/world-manifest.json','utf8'));
const ginkgo=catalogue.objects.filter(r=>r.tags?.['species:wikidata']==='Q43284');
function bounds(parts){const b=new T.Box3();for(const p of parts){let m;if(p.from){const a=new T.Vector3(...p.from),v=new T.Vector3(...p.to).sub(a);m=new T.Matrix4().compose(a.clone().addScaledVector(v,.5),new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),v.clone().normalize()),new T.Vector3(p.width,v.length(),p.width));}else m=new T.Matrix4().compose(new T.Vector3(...p.position),new T.Quaternion(),new T.Vector3(...p.size));b.union(new T.Box3(new T.Vector3(-.5,-.5,-.5),new T.Vector3(.5,.5,.5)).applyMatrix4(m));}return b;}

test('all registered crown forms finish at their declared height and crown diameter at every scale',()=>{
 for(const variant of Object.keys(ENVIRONMENT_VARIANTS))for(const scale of[.6,1,1.7]){
  const o=resolveEnvironmentObject(row(variant,{scale,stabilisation:'none',dimensions:{height:8,crownDiameter:4,trunkDiameter:.3}})),p=environmentParts(o),leaves=bounds(p.filter(p=>p.role==='leaf')),all=bounds(p),trunk=p.find(p=>p.solid);
  near(all.min.y,0);near(all.max.y,8*scale);near(leaves.max.x-leaves.min.x,4*scale);near(leaves.max.z-leaves.min.z,4*scale);near(trunk.size[0],.3*scale);near(environmentCrownRadius(o),2*scale);assert.equal(p.filter(p=>p.solid).length,1);
 }
 assert.equal(new Set(Object.keys(ENVIRONMENT_VARIANTS).map(v=>JSON.stringify(environmentParts(resolveEnvironmentObject(row(v)))))).size,4);
});

test('source species, observed form, dimensions and location retain separate evidence',()=>{
 const before=JSON.stringify(catalogue);assert.equal(ginkgo.length,2);
 for(const r of ginkgo){const o=resolveEnvironmentObject(r);assert.equal(o.form.id,'ginkgo-upright');assert.equal(o.form.selection,'species-tag-to-estimated-form');assert.equal(o.form.basis.state,'model-estimate');assert.deepEqual(o.dimensionClaims,{});assert.ok(o.dimensionsEstimated.includes('height'));assert.equal(o.x,r.x);assert.equal(o.z,r.z);assert.equal(o.id,r.id);assert.equal(o.source.observedAt,r.source.observedAt);}
 const unknown=resolveEnvironmentObject({id:'tree:unknown',kind:'tree',x:0,z:0,tags:{name:'银杏',leaf_cycle:'deciduous',leaf_type:'broadleaved'}});assert.equal(unknown.form,null);
 const source={state:'photo-informed-estimate',source:'https://example.test/complete-photo'},o=resolveEnvironmentObject({...ginkgo[0],variant:'pruned-round',formSource:source,tags:{...ginkgo[0].tags,height:'8 m',diameter_crown:'4 m',diameter:'320'}});assert.equal(o.form.id,'pruned-round');assert.equal(o.form.basis,source);assert.equal(o.dimensionClaims.height.state,'source-claim');near(o.dimensions.trunkDiameter,.32);assert.equal(JSON.stringify(catalogue),before);
});

test('legacy plaza API selects the common form; invalid forms or missing support measurements fail early',()=>{
 const o=resolveEnvironmentObject(row(undefined));assert.equal(o.form.id,'spreading-crown');assert.equal(o.form.selection,'profile-default');assert.equal(o.stabilisation,'tripod');assert.equal(environmentParts(o).filter(p=>p.role==='wood').length,3);
 const invalid=[row('missing'),{...row('ginkgo-upright'),kind:'bench'},row('spreading-crown',{stabilisation:'guessed'}),{id:'tree:missing',kind:'tree',variant:'pruned-round',profile:'custom',x:0,z:0}];
 for(const r of invalid)assert.throws(()=>resolveEnvironmentObject(r,{profiles:{...ENVIRONMENT_PROFILES,custom:{height:7}}}),RangeError);
 assert.throws(()=>resolveEnvironmentObject(row('ginkgo-upright'),{variants:{'ginkgo-upright':{...ENVIRONMENT_VARIANTS['ginkgo-upright'],tierWidths:[.8,.5]}}}),RangeError);
 assert.throws(()=>resolveEnvironmentObject({...ginkgo[0],stabilisation:'tripod'}),/supportHeight/);
 assert.equal(environmentParts(resolveEnvironmentObject(row('pruned-round',{stabilisation:'none'}))).filter(p=>p.role==='wood').length,0);
});

test('one family revision reaches distinct source instances, actual matrices, trunk occupancy and metre UV',()=>{
 const surfaces=createPixelPalette(),materialFor=role=>new T.MeshLambertMaterial({map:surfaces.texture(role==='leaf'?'leaf':'bark')}),profiles={...ENVIRONMENT_PROFILES,tree:{height:10,crownDiameter:7,trunkDiameter:.6}},variants={...ENVIRONMENT_VARIANTS,'ginkgo-upright':{...ENVIRONMENT_VARIANTS['ginkgo-upright'],stemRatio:.65,tierWidths:[.7,1,.5,.15]}};
 const a=createEnvironmentKit({materialFor}),b=createEnvironmentKit({materialFor,profiles,variants}),entry=()=>({originX:-6144,originZ:2048,group:new T.Group(),furniture:[]}),ae=entry(),be=entry(),rows=ginkgo.map(r=>({...r,y:20})),aa=a.build(ae,rows),bb=b.build(be,rows);
 assert.equal(aa.batches.length,2);assert.equal(bb.batches.length,2);assert.equal(b.evidence().materials,2);assert.equal(aa.root.children.find(m=>m.name==='environment-leaf').count,16);const bark=bb.root.children.find(m=>m.name==='environment-bark'),m=new T.Matrix4(),p=new T.Vector3(),q=new T.Quaternion(),s=new T.Vector3();
 for(let i=0;i<rows.length;i++){const object=bb.objects[i];assert.equal(object.dimensions.height,10);assert.equal(object.form.shape.stemRatio,.65);near(environmentCrownRadius(object),3.5);near(be.furniture[i].maxY,26.5);near(be.furniture[i].halfAlong,.3);assert.equal(object.id,aa.objects[i].id);assert.equal(object.x,aa.objects[i].x);const index=bark.userData.instanceOwners.indexOf(object.id);bark.getMatrixAt(index,m);m.decompose(p,q,s);near(s.y,6.5);near(s.x,.6);near(p.y,23.25);near(p.x,object.x-be.originX,1e-4);}
 const shader={vertexShader:'#include <uv_vertex>'};bark.material.onBeforeCompile(shader);assert.ok(shader.vertexShader.includes('instancePartSize'));assert.equal(bark.geometry.attributes.instancePartSize.count,bark.count);
 for(const made of[aa,bb])made.root.traverse(o=>o.geometry?.dispose());a.dispose();b.dispose();surfaces.dispose();assert.equal(a.evidence().materials,0);assert.equal(b.evidence().disposed,true);
});

test('shared form revisions reach two authored tree groups without duplicating material roles or moving instances',()=>{
 const rows=[row('ginkgo-upright',{id:'wuyi:ginkgo',scale:1.1,dimensions:{height:9.5,crownDiameter:4}}),row('pruned-round',{id:'wuyi:clipped',x:-2848,z:64,scale:1.15,stabilisation:'none',dimensions:{height:3.5,crownDiameter:2.7,trunkDiameter:.18}})],materialFor=()=>new T.MeshLambertMaterial(),a=createEnvironmentKit({materialFor}),variants=Object.fromEntries(Object.entries(ENVIRONMENT_VARIANTS).map(([id,v])=>[id,{...v,stemRatio:.6}])),b=createEnvironmentKit({materialFor,variants}),e=()=>({originX:-3072,originZ:0,group:new T.Group(),furniture:[]}),ae=e(),be=e(),aa=a.build(ae,rows),bb=b.build(be,rows);
 for(let i=0;i<2;i++){const x=aa.objects[i],y=bb.objects[i];assert.equal(x.id,y.id);assert.equal(x.yaw,y.yaw);near(x.x,y.x);near(x.z,y.z);assert.notEqual(environmentColliders(x)[0].maxY,environmentColliders(y)[0].maxY);near(environmentColliders(y)[0].maxY,y.dimensions.height*y.scale*.6);}
 assert.equal(a.evidence().materials,b.evidence().materials);assert.equal(bb.batches.length,3);for(const made of[aa,bb])made.root.traverse(o=>o.geometry?.dispose());a.dispose();b.dispose();
});

test('actual crown dimensions govern source suppression across chunk edges and remain independent of trunk collision',()=>{
 const c=structuredClone(catalogue),r={...ginkgo[0],x:-1024.1,z:12,chunkKey:'-2_0',scale:1.5,tags:{...ginkgo[0].tags,diameter_crown:'8'}};c.objects=[r];c.activeChunkKeys=['-2_0','-1_0'].sort();c.byChunk={'-2_0':[r.id]};c.counts={tree:1,bench:0,lamp:0,guidepost:0};const source=validateEnvironmentCatalog(c,{...manifest,chunks:{'-2_0':'a','-1_0':'b'}}),o=resolveEnvironmentObject(r);
 near(environmentCrownRadius(o),6);assert.ok(source.suppressesProxy(-1018.3,12,0));assert.equal(source.suppressesProxy(-1017.9,12,0),false);near(environmentColliders(o)[0].halfAlong,.35*1.5/2);near(source.forChunk('-2_0')[0].x,-1024.1);assert.equal(environmentCrownRadius(resolveEnvironmentObject({id:'b',kind:'bench',x:0,z:0})),0);
});
