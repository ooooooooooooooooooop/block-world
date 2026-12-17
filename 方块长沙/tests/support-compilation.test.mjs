import test from 'node:test';import assert from 'node:assert/strict';import * as T from 'three';import {createSurfaceOpenings} from '../src/surface-openings.mjs';import {walkSurface,createWalkSurfaceIndex,walkFootprintFits} from '../src/walk-spaces.mjs';
const body=(x,z,r=.525)=>Array.from({length:12},(_,i)=>{const a=(i+.5)*Math.PI/6,R=r/Math.cos(Math.PI/12);return[x+Math.cos(a)*R,0,z+Math.sin(a)*R];}).flat();
test('compiled coverage retains selected region order, frame, holes, winding and height bounds',()=>{
 const regions=[{id:'floor',layers:['support'],polygon:[[8190,-3],[8196,-3],[8196,3],[8190,3]],holes:[[[8192,.2],[8192.001,.2],[8192.001,.201],[8192,.201]]],minY:-.1,maxY:.1},{id:'overlap',layers:['support'],polygon:[[8194,-1],[8198,-1],[8198,1],[8194,1]]},{id:'upper',layers:['support'],polygon:[[8180,-10],[8210,-10],[8210,10],[8180,10]],minY:4,maxY:5}],o=createSurfaceOpenings(regions),q=o.compileCoverage({originX:8192,layer:'support'});
 for(let i=0;i<200;i++){const p=body(Math.sin(i*1.17)*5,Math.cos(i*1.61)*3),expected=o.uncoveredArea(p,{originX:8192,layer:'support'}),actual=q.uncoveredArea(p);assert.ok(Math.abs(expected-actual)<1e-7);assert.equal(actual<1e-7,expected<1e-7);}
 assert.equal(q.uncoveredArea(body(5,0),{ids:['floor']})>0,true);assert.equal(q.uncoveredArea(body(5,0),{ids:['overlap','floor']})<1e-7,true);assert.throws(()=>q.uncoveredArea(body(0,0),{ids:['missing']}),/Unknown/);
 assert.ok(q.uncoveredArea(body(0,0))>1e-7,'a real interior hole remains unsupported');assert.equal(q.evidence().originX,8192);
});
function fixture(rotation=0,translation=0){
 const material=new T.MeshBasicMaterial(),group=new T.Group(),shape=new T.Shape();shape.moveTo(-5,-3);shape.lineTo(5,-3);shape.lineTo(5,3);shape.lineTo(-5,3);shape.closePath();const hole=new T.Path();hole.moveTo(.2,.1);hole.lineTo(.201,.1);hole.lineTo(.201,.101);hole.lineTo(.2,.101);hole.closePath();shape.holes.push(hole);
 const floor=new T.Mesh(new T.ShapeGeometry(shape),material);floor.rotation.x=-Math.PI/2;floor.position.y=4;walkSurface(floor,{id:'public',spaceId:'mall',level:'L2'});group.add(floor);
 const upper=new T.Mesh(new T.PlaneGeometry(20,20),material);upper.rotation.x=-Math.PI/2;upper.position.y=4.1;walkSurface(upper,{id:'private',spaceId:'private',level:'L2'});group.add(upper);group.position.set(translation,0,translation/2);group.rotation.y=rotation;const index=createWalkSurfaceIndex(group);return{group,index,material};
}
test('compiled actual footprints match direct geometry across transforms, body sizes and step predicates',()=>{
 for(const[rotation,translation]of[[0,0],[.37,8192],[-1.1,-8192]]){const f=fixture(rotation,translation),entry={walkSurfaceIndex:f.index},acceptSurface=m=>m.spaceId==='mall'&&m.level==='L2',q=f.index.compileFootprint({originX:translation,originZ:translation/2,acceptSurface});
  for(let i=0;i<180;i++){const local=new T.Vector3(Math.sin(i*2.13)*5,4,Math.cos(i*3.17)*3),p=local.applyMatrix4(f.group.matrixWorld),radius=i%2?.525:.27,maxStep=i%3?.2:.72;assert.equal(q.fits(p.x,p.z,p.y,radius,{maxStep}),walkFootprintFits([entry],p.x,p.z,p.y,radius,{maxStep,acceptSurface}),String(i));}
  assert.ok(q.evidence().queries===180);f.index.dispose();assert.equal(q.fits(translation,translation/2,4,.525),false);assert.throws(()=>f.index.compileFootprint(),/disposed/);f.group.traverse(o=>o.geometry?.dispose());f.material.dispose();
 }
});
test('compiled predicates cannot borrow a private or other-level floor and rebuilding makes a new support snapshot',()=>{
 const f=fixture(),publicOnly=f.index.compileFootprint({acceptSurface:m=>m.spaceId==='mall'}),all=f.index.compileFootprint();
 assert.equal(publicOnly.fits(.2,-.1,4,.525,{maxStep:.2}),false);assert.equal(all.fits(.2,-.1,4,.525,{maxStep:.2}),true);f.index.dispose();
 const g=fixture();g.group.children[0].position.x=20;g.index.dispose();g.index=createWalkSurfaceIndex(g.group);const moved=g.index.compileFootprint({acceptSurface:m=>m.spaceId==='mall'});assert.equal(moved.fits(-2,0,4,.525,{maxStep:.2}),false);assert.equal(moved.fits(18,0,4,.525,{maxStep:.2}),true);assert.equal(publicOnly.fits(-2,0,4,.525),false);
 for(const a of[f,g]){a.index.dispose();a.group.traverse(o=>o.geometry?.dispose());a.material.dispose();}
});
