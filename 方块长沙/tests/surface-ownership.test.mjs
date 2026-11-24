import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {ownVisibleSurface,resolveVisibleSurfaces} from '../src/surface-ownership.mjs';
import {walkSurface,createWalkSurfaceIndex,walkSurfaceAt} from '../src/walk-spaces.mjs';
import {createSurfaceOpenings,regionShape} from '../src/surface-openings.mjs';
const material=new T.MeshBasicMaterial(),near=(a,b,e=1e-5)=>assert.ok(Math.abs(a-b)<e,`${a} vs ${b}`);
const plane=(polygon,y,holes=[])=>{const m=new T.Mesh(new T.ShapeGeometry(regionShape({polygon,holes})).rotateX(-Math.PI/2),material);m.position.y=y;return m;};
const square=(x,z,r)=>[[x-r,z-r],[x+r,z-r],[x+r,z+r],[x-r,z+r]];
const slab=(root)=>{const m=new T.Mesh(new T.BoxGeometry(10,.4,10),material);m.position.y=-.2;m.userData.buildingVolume='slab';root.add(m);return m;};
const hits=(root,x,z,y=0)=>{root.updateWorldMatrix(true,true);const p=new T.Vector3(x,y+.02,z).applyMatrix4(root.matrixWorld),ray=new T.Raycaster(p,new T.Vector3(0,-1,0),0,.04);return ray.intersectObject(root,true).filter(h=>h.face.normal.y>.5);};
const dispose=root=>root.traverse(o=>o.geometry?.dispose());

test('a finish owns only its actual horizontal union while holes, a true separated plane, walls and undersides remain',()=>{
 const root=new T.Group(),host=slab(root),finish=walkSurface(plane(square(0,0,3),0,[square(0,0,.6)]),{id:'public',kind:'floor'});root.add(finish);
 const gap=ownVisibleSurface(plane(square(4,0,.4),.001),{id:'separated',priority:1});root.add(gap);
 const uncut=g=>{const a=g.index?g.toNonIndexed():g,p=a.attributes.position,n=a.attributes.normal,rows=[];for(let i=0;i<p.count;i+=3)if(n.getY(i)<.5)rows.push(...Array.from({length:9},(_,j)=>p.array[i*3+j]));if(a!==g)a.dispose();return rows;},walls=uncut(host.geometry);
 const r=resolveVisibleSurfaces(root);near(r.removedSquareMetres,36-1.44);assert.equal(r.changedMeshes,1);
 assert.equal(hits(root,1.2,.8).length,1);assert.equal(new Set(hits(root,.17,.11).map(h=>h.object)).size,1,'a hole in the finish leaves the real structural cap');assert.equal(new Set(hits(root,3.93,.17).map(h=>h.object)).size,2,'a genuine one-millimetre separated face is retained');
 assert.deepEqual(uncut(host.geometry),walls);dispose(root);
});

test('treads win over public floors and both win over structure; private visual finishes do not create walking permission',()=>{
 const root=new T.Group();slab(root);const floor=walkSurface(plane(square(0,0,3),0),{id:'public',kind:'floor',priority:1}),tread=walkSurface(plane(square(1,0,.7),0),{id:'stair',kind:'stairs',priority:0});root.add(floor,tread);
 const privateFloor=ownVisibleSurface(plane(square(-4,0,.5),0),{id:'window-floor',priority:2});root.add(privateFloor);const index=createWalkSurfaceIndex(root),entry={walkSurfaceIndex:index};
 const before=walkSurfaceAt([entry],1,.1,0),r=resolveVisibleSurfaces(root);assert.ok(r.changedMeshes>=2);assert.equal(hits(root,1,.1)[0].object,tread);assert.equal(hits(root,1,.1).length,1);assert.equal(hits(root,-4,.1).length,1);
 assert.deepEqual(walkSurfaceAt([entry],1,.1,0),before);assert.equal(walkSurfaceAt([entry],-4,.1,0),null);index.dispose();dispose(root);
});

test('actual transformed frames, reflections and stacked levels use the same ownership while shared geometries remain independently usable',()=>{
 for(const origin of[-8192,0,8192])for(const mirror of[-1,1]){
  const root=new T.Group();root.position.set(origin,0,-origin);root.rotation.y=.61;root.scale.x=mirror;const host=slab(root),other=new T.Mesh(host.geometry,material);other.position.set(20,-.2,0);other.userData.buildingVolume='other';root.add(other);
  const original=other.geometry,floor=walkSurface(plane(square(0,0,2),0),{id:'floor',priority:1}),upper=walkSurface(plane(square(0,0,1),4),{id:'upper',priority:1});root.add(floor,upper);
  const r=resolveVisibleSurfaces(root);near(r.removedSquareMetres,16);assert.equal(other.geometry,original);assert.notEqual(host.geometry,original);assert.equal(hits(root,.7,.3).length,1);assert.equal(hits(root,.7,.3,4).length,1);assert.ok(other.geometry.attributes.position.count>0);dispose(root);
 }
});

test('clipping interpolates every packed channel and preserves material groups and a changed finish anchor',()=>{
 const cut=createSurfaceOpenings([{id:'left',polygon:[[-2,-2],[0,-2],[0,2],[-2,2]],layers:['finish']}]).compileCut({layer:'finish'}),tri=[[-1,0,-1,0,.2,7],[1,0,-1,1,.2,7],[1,0,1,1,.8,7]],pieces=cut.cutPolygon(tri);
 for(const p of pieces.flat()){near(p[3],(p[0]+1)/2);near(p[4],.2+(p[2]+1)*.3);near(p[5],7);}assert.throws(()=>cut.cutPolygon(tri,{ids:['missing']}),/Unknown/);
 const root=new T.Group(),host=slab(root),p=host.geometry.attributes.position;host.geometry.setAttribute('signal',new T.Float32BufferAttribute(Array.from({length:p.count},(_,i)=>p.getX(i)*2+p.getZ(i)),1));
 root.add(walkSurface(plane(square(0,0,2),0),{id:'floor'}));const r=resolveVisibleSurfaces(root);assert.ok(r.removedSquareMetres>0);assert.equal(host.geometry.groups.length,6);let covered=0;for(const group of host.geometry.groups){assert.equal(group.start,covered);covered+=group.count;}assert.equal(covered,host.geometry.attributes.position.count);
 const a=host.geometry.attributes;for(let i=0;i<a.position.count;i++)near(a.signal.getX(i),a.position.getX(i)*2+a.position.getZ(i));dispose(root);
 const changed=new T.Group();slab(changed);changed.add(walkSurface(plane(square(0,0,2),.12),{id:'floor'}));assert.equal(resolveVisibleSurfaces(changed).removedSquareMetres,0);dispose(changed);
 const coordinated=new T.Group(),raised=slab(coordinated);raised.position.y+=.12;coordinated.add(walkSurface(plane(square(0,0,2),.12),{id:'floor'}));near(resolveVisibleSurfaces(coordinated).removedSquareMetres,16);dispose(coordinated);
});

test('visible claim holes retain actual open structural shafts and deterministic finish selection',()=>{
 const build=reverse=>{const root=new T.Group(),cap=plane(square(0,0,4),0,[square(0,0,1)]);cap.userData.buildingVolume='shaft-slab';root.add(cap);const a=walkSurface(plane(square(0,0,3),0,[square(0,0,1)]),{id:'a',priority:1}),b=ownVisibleSurface(plane(square(2,0,1),0),{id:'b',priority:2});root.add(...(reverse?[b,a]:[a,b]));return{root,a};};
 for(const reverse of[false,true]){const {root,a}=build(reverse);resolveVisibleSurfaces(root);assert.equal(hits(root,0,.1).length,0);assert.equal(hits(root,1.7,.2).length,1);assert.equal(hits(root,1.7,.2)[0].object,a);dispose(root);}
 assert.throws(()=>ownVisibleSurface(new T.Group(),{id:'bad'}),/Invalid/);
});

test('an assembly owner may be a different render tile from every source point',()=>{
 const root=new T.Group();root.position.set(4096,0,-3072);const shift=new T.Group();shift.position.set(-6896,0,3500);root.add(shift);slab(shift);shift.add(walkSurface(plane(square(0,0,2),0),{id:'cross-owner'}));
 const r=resolveVisibleSurfaces(root);near(r.removedSquareMetres,16,.01);const ray=new T.Raycaster(new T.Vector3(-2799.3,.02,428.3),new T.Vector3(0,-1,0),0,.04);root.updateWorldMatrix(true,true);assert.equal(ray.intersectObject(root,true).length,1);dispose(root);
});

test('overlapping structural hosts select one source cap outside finishes without erasing their real union',()=>{
 for(const reverse of[false,true]){
  const root=new T.Group(),a=slab(new T.Group()),b=slab(new T.Group());a.userData.buildingVolume='a';b.userData.buildingVolume='b';b.position.x=3;root.add(...(reverse?[b,a]:[a,b]));
  const r=resolveVisibleSurfaces(root);near(r.removedSquareMetres,70);assert.equal(hits(root,1.1,.2).length,1);assert.equal(hits(root,1.1,.2)[0].object,a);assert.equal(hits(root,6.1,.2).length,1);assert.equal(hits(root,-3.2,.1).length,1);dispose(root);
 }
});
