import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  SURFACE_METRO_EXITS,
  SURFACE_METRO_EXIT_PROFILE,
  surfaceExitAt,
  surfaceExitBoundary,
  surfaceExitOffset,
  surfaceExitPolygons
} from '../src/wuyi-metro-exits.mjs';
import {hitsFurniture} from '../src/world.mjs';
import {ACTOR_BODY} from '../src/actor-motion.mjs';
import { decorateSurfaceMetroExits } from '../src/wuyi-metro-render.mjs';

function pointAt(exit, along, lateral = 0) {
  return {
    x: exit.x + exit.dx * along - exit.dz * lateral,
    z: exit.z + exit.dz * along + exit.dx * lateral
  };
}

test('four photo-backed POIs retain exact coordinates and explicit estimate provenance', () => {
  const original=SURFACE_METRO_EXITS.filter(e=>['1','2','4','8'].includes(e.id));
  assert.deepEqual(original.map(({ id }) => id), ['1', '2', '4', '8']);
  for (const exit of original) {
    assert.equal(exit.profile, SURFACE_METRO_EXIT_PROFILE);
    assert.equal(exit.positionAccuracyProven, false);
    assert.equal(exit.orientationEstimated, true);
    assert.equal(exit.dimensionsEstimated, true);
    assert.equal(exit.surveyed, false);
    assert.equal(exit.photoYear, 2025);
    assert.match(exit.sourcePhoto, /\.png$/);
    assert.equal(exit.sourceKind, 'provider named POI, not surveyed');
  }
  assert.deepEqual(
    original.map(({ x, z, dx, dz }) => [x, z, dx, dz]),
    [
      [-2976.665, 157.598, 1, 0],
      [-2886.025, 168.77, Math.SQRT1_2, Math.SQRT1_2],
      [-2833.185, 179.05, 0, 1],
      [-2974.618, 111.79, 1, 0]
    ]
  );
});

test('shared profile gives traversable plinth, landing, and descending treads', () => {
  const exit = SURFACE_METRO_EXITS[0];
  const plinth = pointAt(exit, -2.0);
  const landing = pointAt(exit, 1.2);
  const firstStair = pointAt(exit, 2.6);
  const bottom = pointAt(exit, 13.9);

  assert.equal(surfaceExitOffset(plinth.x, plinth.z), 0.16);
  assert.equal(surfaceExitOffset(landing.x, landing.z), 0.48);
  assert.ok(surfaceExitOffset(firstStair.x, firstStair.z) < 0.48);
  assert.equal(surfaceExitOffset(bottom.x, bottom.z), -3.6);
  assert.equal(surfaceExitOffset(exit.x + exit.dx * 15, exit.z + exit.dz * 15), null);
  assert.equal(surfaceExitAt(exit.x, exit.z).exit.id, exit.id);
});

test('clip polygons include the approach and collision blocks only the below-grade side/back band', () => {
  const polygons = surfaceExitPolygons();
  assert.equal(polygons.length, 6);
  for (const polygon of polygons) {
    assert.equal(polygon.surveyed, false);
    assert.equal(polygon.dimensionsEstimated, true);
    assert.ok(polygon.points.length === 4);
  }

  const exit = SURFACE_METRO_EXITS[1];
  const sideWallOutside = pointAt(exit, 5, SURFACE_METRO_EXIT_PROFILE.width / 2 + 0.3);
  const farOutside = pointAt(exit, 5, SURFACE_METRO_EXIT_PROFILE.width / 2 + 1.2);
  const frontOutside = pointAt(exit, -SURFACE_METRO_EXIT_PROFILE.approach - 0.3);

  assert.equal(surfaceExitBoundary(sideWallOutside.x, sideWallOutside.z, -1), true);
  assert.equal(surfaceExitBoundary(sideWallOutside.x, sideWallOutside.z, 0), false);
  assert.equal(surfaceExitBoundary(farOutside.x, farOutside.z, -1), false);
  assert.equal(surfaceExitBoundary(frontOutside.x, frontOutside.z, -1), false);
  const backWallOutside = pointAt(exit, SURFACE_METRO_EXIT_PROFILE.length + 0.3);
  assert.equal(surfaceExitBoundary(backWallOutside.x, backWallOutside.z, -1), true);
});

test('renderer draws eligible exits once with line colors, numbers, and bounded wall collisions', () => {
  const group = new THREE.Group();
  const entry = { originX: -3072, originZ: 0, furniture: [] };
  const material = new THREE.MeshStandardMaterial({ color: '#888888' });
  const materials = {
    pavement: material,
    cream: material,
    dark: material,
    trim: material,
    clearGlass: material,
    orange: material,
    glow: material,
    leaf: material,
    hedge: material
  };
  const labels = [];
  const sign = (_group, text) => labels.push(text);

  decorateSurfaceMetroExits(group, entry, () => 50, materials, sign);

  assert.equal(labels.length, 24);
  for (const id of ['1', '2', '4', '8']) {
    assert.ok(labels.includes(id + ' 出入口'));
  }
  assert.ok(labels.includes('1号线'));
  assert.ok(labels.includes('2号线'));
  assert.ok(group.children.length > 100);
  assert.ok(entry.furniture.length >= 4);
  for (const obstacle of entry.furniture) {
    assert.ok(Number.isFinite(obstacle.minY));
    assert.ok(obstacle.maxY > obstacle.minY);
  }

  const outside = new THREE.Group();
  decorateSurfaceMetroExits(outside,
    { originX: 0, originZ: 0, furniture: [] }, () => 50, materials, sign);
  assert.equal(outside.children.length, 0);
});

test('rendered stair rails share the signed lateral convention and full descent of the walking surface',()=>{
 const g=new THREE.Group(),e={originX:-3072,originZ:0,furniture:[]},m=new THREE.MeshLambertMaterial(),materials=Object.fromEntries(['pavement','cream','dark','trim','clearGlass','orange','glow','leaf','hedge'].map(k=>[k,m]));decorateSurfaceMetroExits(g,e,()=>50,materials,()=>{});
 for(const exit of SURFACE_METRO_EXITS)for(const lateral of[(-2.15-.86)*exit.profile.width/6.4,(-2.15+.86)*exit.profile.width/6.4]){
  const mid=(exit.profile.length+exit.profile.landingLength)/2,pos=pointAt(exit,mid,lateral),rail=g.children.find(o=>o.geometry?.parameters?.width===.075&&o.geometry.parameters.height===.075&&Math.hypot(o.position.x+e.originX-pos.x,o.position.z+e.originZ-pos.z)<1e-5);assert.ok(rail);
  assert.ok(Math.abs(surfaceExitAt(pos.x,pos.z).lateral-lateral)<1e-8);
  const half=rail.geometry.parameters.depth/2,a=new THREE.Vector3(0,0,-half).applyQuaternion(rail.quaternion),b=new THREE.Vector3(0,0,half).applyQuaternion(rail.quaternion);assert.ok(Math.abs((b.y-a.y)+exit.profile.depth+exit.profile.topRise)<1e-8);assert.ok(Math.abs((b.x-a.x)*exit.dx+(b.z-a.z)*exit.dz-(exit.profile.length-exit.profile.landingLength))<1e-8);
 }
});

test('station labels sit outside the front header face and the end wall closes the below-grade void',()=>{
 const g=new THREE.Group(),e={originX:-3072,originZ:0,furniture:[]},m=new THREE.MeshLambertMaterial(),materials=Object.fromEntries(['pavement','cream','dark','trim','clearGlass','orange','glow','leaf','hedge'].map(k=>[k,m]));
 const labels=[];decorateSurfaceMetroExits(g,e,()=>50,materials,(_g,text,x,y,z,w,h,yaw)=>labels.push({text,x:x+e.originX,z:z+e.originZ,yaw}));
 for(const exit of SURFACE_METRO_EXITS){
  const label=labels.find(l=>l.text===exit.id+' 出入口');
  const along=(label.x-exit.x)*exit.dx+(label.z-exit.z)*exit.dz;
  assert.ok(along < -1.95-.1,'label must lie in front of the opaque header');
  assert.ok(Math.sin(label.yaw)*exit.dx+Math.cos(label.yaw)*exit.dz < -.99,'front must face approach');
  const pos=pointAt(exit,exit.profile.length),back=g.children.find(o=>o.geometry?.parameters?.width===exit.profile.width&&o.geometry.parameters.depth===.2&&Math.hypot(o.position.x+e.originX-pos.x,o.position.z+e.originZ-pos.z)<1e-5);
  assert.ok(back);assert.ok(back.position.y+back.geometry.parameters.height/2>=53.8);
 }
});

test('northwest-facing exit 2 keeps the diagonal stair lane clear but blocks its rotated rails',()=>{
 const g=new THREE.Group(),e={originX:-3072,originZ:0,furniture:[]},m=new THREE.MeshLambertMaterial(),materials=Object.fromEntries(['pavement','cream','dark','trim','clearGlass','orange','glow','leaf','hedge'].map(k=>[k,m]));decorateSurfaceMetroExits(g,e,()=>50,materials,()=>{});
 const exit=SURFACE_METRO_EXITS.find(e=>e.id==='2');assert.ok(exit.dx>0&&exit.dz>0);assert.match(exit.orientationSource,/5136437/);
 for(let along=0;along<13;along+=.25){const p=pointAt(exit,along,-2.15),y=50.1+surfaceExitOffset(p.x,p.z);assert.equal(hitsFurniture(e,p.x,p.z,y),false,'walkable diagonal lane');}
 const rail=pointAt(exit,8.25,-1.29);assert.equal(hitsFurniture(e,rail.x,rail.z,49),true,'rail stops crossing');assert.equal(hitsFurniture(e,rail.x,rail.z,60),false,'height layers stay separate');
});

test('the four station labels occupy separate spans on every header',()=>{
 const g=new THREE.Group(),e={originX:-3072,originZ:0,furniture:[]},m=new THREE.MeshLambertMaterial(),materials=Object.fromEntries(['pavement','cream','dark','trim','clearGlass','orange','glow','leaf','hedge'].map(k=>[k,m])),labels=[];
 decorateSurfaceMetroExits(g,e,()=>50,materials,(_g,text,x,y,z,w)=>labels.push({text,x:x+e.originX,z:z+e.originZ,w}));
 for(const exit of SURFACE_METRO_EXITS){const spans=labels.filter(l=>Math.abs((l.x-exit.x)*exit.dx+(l.z-exit.z)*exit.dz+2.065)<1e-5).map(l=>{const c=-(l.x-exit.x)*exit.dz+(l.z-exit.z)*exit.dx;return[c-l.w/2,c+l.w/2];}).sort((a,b)=>a[0]-b[0]);assert.equal(spans.length,4);for(let j=1;j<spans.length;j++)assert.ok(spans[j][0]>spans[j-1][1]);}
});

// Photographer GPS and a reconstructed door anchor are deliberately different fields.
test('5 and 7 use dated photograph context and distinct profiles without claiming measured positions',()=>{
 const added=SURFACE_METRO_EXITS.filter(e=>['5','7'].includes(e.id));assert.equal(added.length,2);
 for(const e of added){assert.equal(e.gcj02,null);assert.equal(e.wgs84,null);assert.equal(e.photographerWgs84.length,2);assert.match(e.sourceKind,/reconstructed/);assert.equal(e.positionAccuracyProven,false);assert.notEqual(e.profile,SURFACE_METRO_EXIT_PROFILE);assert.ok(e.profile.width>=5);assert.ok(e.profile.topRise/e.profile.plinthSteps<=.18);}
 assert.deepEqual(added.map(e=>[e.dx,e.dz]),[[-1,0],[0,1]]);
});

test('custom profiles for exits 5 and 7 monotonically step across plinth, 0.72m landing, and descending treads to -3.6m', () => {
  const expectedSpecs = [
    { id: '5', width: 8.4, length: 16, topRise: 0.72, plinthSteps: 6 },
    { id: '7', width: 5.4, length: 14, topRise: 0.72, plinthSteps: 5 }
  ];
  for (const spec of expectedSpecs) {
    const exit = SURFACE_METRO_EXITS.find((e) => e.id === spec.id);
    const p = exit.profile;
    assert.equal(p.width, spec.width);
    assert.equal(p.length, spec.length);
    assert.equal(p.topRise, spec.topRise);
    assert.equal(p.plinthSteps, spec.plinthSteps);
    assert.equal(exit.positionAccuracyProven, false);
    assert.equal(exit.surveyed, false);

    // Approach plinth: strictly ascending step by step to 0.72m
    const plinthRun = p.approach / p.plinthSteps;
    let prev = 0;
    for (let i = 0; i < p.plinthSteps; i++) {
      const along = -p.approach + (i + 0.5) * plinthRun;
      const q = pointAt(exit, along);
      const offset = surfaceExitOffset(q.x, q.z);
      const expected = (p.topRise * (i + 1)) / p.plinthSteps;
      assert.ok(Math.abs(offset - expected) < 1e-12, `exit ${exit.id} plinth step ${i}`);
      assert.ok(offset > prev, `exit ${exit.id} plinth must strictly rise at step ${i}`);
      prev = offset;
    }
    assert.ok(Math.abs(prev - 0.72) < 1e-12);

    // Landing plateau at 0.72m across custom width
    for (const along of [0.1, p.landingLength / 2, p.landingLength - 0.1]) {
      const q = pointAt(exit, along);
      assert.equal(surfaceExitOffset(q.x, q.z), 0.72);
    }
    for (const side of [-1, 1]) {
      const inside = pointAt(exit, p.landingLength / 2, side * (p.width / 2 - 0.1));
      const outside = pointAt(exit, p.landingLength / 2, side * (p.width / 2 + 0.1));
      assert.equal(surfaceExitOffset(inside.x, inside.z), 0.72);
      assert.equal(surfaceExitAt(inside.x, inside.z).exit.id, exit.id);
      assert.equal(surfaceExitOffset(outside.x, outside.z), null);
    }

    // Descending treads: strictly decreasing step by step from 0.72m down to -3.6m
    const stairRun = (p.length - p.landingLength) / p.stairSteps;
    prev = p.topRise;
    for (let i = 0; i < p.stairSteps; i++) {
      const along = p.landingLength + (i + 0.5) * stairRun;
      const q = pointAt(exit, along);
      const offset = surfaceExitOffset(q.x, q.z);
      const expected = p.topRise - ((p.topRise + p.depth) * (i + 1)) / p.stairSteps;
      assert.ok(Math.abs(offset - expected) < 1e-12, `exit ${exit.id} descent step ${i}`);
      assert.ok(offset < prev, `exit ${exit.id} descent must strictly drop at step ${i}`);
      prev = offset;
    }
    assert.ok(Math.abs(prev - -3.6) < 1e-12);

    // Outside longitudinal bounds returns null
    const ahead = pointAt(exit, -p.approach - 0.2);
    const beyond = pointAt(exit, p.length + 0.2);
    assert.equal(surfaceExitOffset(ahead.x, ahead.z), null);
    assert.equal(surfaceExitOffset(beyond.x, beyond.z), null);
  }

  // Exit 5 extends to 16m (past default 14m)
  const exit5 = SURFACE_METRO_EXITS.find((e) => e.id === '5');
  const deep5 = pointAt(exit5, 15.0);
  assert.equal(surfaceExitAt(deep5.x, deep5.z).exit.id, '5');
  assert.ok(surfaceExitOffset(deep5.x, deep5.z) < -2.5);
});

test('exits 5 and 7 enforce below-grade side and back boundaries at custom dimensions while staying open at grade', () => {
  for (const id of ['5', '7']) {
    const exit = SURFACE_METRO_EXITS.find((e) => e.id === id);
    const p = exit.profile;
    const halfW = p.width / 2;

    // Both side walls: blocked below grade within boundaryBand, open at grade and beyond band
    for (const side of [-1, 1]) {
      const sideBand = pointAt(exit, p.length / 2, side * (halfW + 0.3));
      const farSide = pointAt(exit, p.length / 2, side * (halfW + p.boundaryBand + 0.3));
      const besidePlinth = pointAt(exit, -0.5, side * (halfW + 0.3));
      assert.equal(surfaceExitBoundary(sideBand.x, sideBand.z, -1), true, `exit ${id} side ${side} blocks below grade`);
      assert.equal(surfaceExitBoundary(sideBand.x, sideBand.z, 0), false, `exit ${id} side ${side} allows surface`);
      assert.equal(surfaceExitBoundary(sideBand.x, sideBand.z, -0.72), false, `exit ${id} side ${side} threshold open`);
      assert.equal(surfaceExitBoundary(farSide.x, farSide.z, -1), false, `exit ${id} far side ${side} open`);
      assert.equal(surfaceExitBoundary(besidePlinth.x, besidePlinth.z, -1), false, `exit ${id} plinth side ${side} open`);
    }

    // Back wall: blocked below grade within boundaryBand, open at grade and beyond band
    for (const lateral of [0, halfW - 0.2, -(halfW - 0.2)]) {
      const backBand = pointAt(exit, p.length + 0.3, lateral);
      const farBack = pointAt(exit, p.length + p.boundaryBand + 0.3, lateral);
      assert.equal(surfaceExitBoundary(backBand.x, backBand.z, -1), true, `exit ${id} back blocks below grade`);
      assert.equal(surfaceExitBoundary(backBand.x, backBand.z, 0), false, `exit ${id} back allows surface`);
      assert.equal(surfaceExitBoundary(farBack.x, farBack.z, -1), false, `exit ${id} far back open`);
    }

    // Front approach outside and interior never trigger boundary
    const frontOutside = pointAt(exit, -p.approach - 0.3);
    const interior = pointAt(exit, p.length / 2, halfW - 0.2);
    assert.equal(surfaceExitBoundary(frontOutside.x, frontOutside.z, -1), false);
    assert.equal(surfaceExitBoundary(interior.x, interior.z, -1), false);
  }

  // Custom-dimension verification against default 6.4m x 14m footprint
  const exit5 = SURFACE_METRO_EXITS.find((e) => e.id === '5');
  const exit5InsidePast14 = pointAt(exit5, 14.3);
  assert.equal(surfaceExitBoundary(exit5InsidePast14.x, exit5InsidePast14.z, -1), false);

  const exit7 = SURFACE_METRO_EXITS.find((e) => e.id === '7');
  const exit7NarrowSide = pointAt(exit7, 7, 3.0); // 2.7 + 0.3: outside 5.4m width, inside default 6.4m
  assert.equal(surfaceExitBoundary(exit7NarrowSide.x, exit7NarrowSide.z, -1), true);
  assert.equal(surfaceExitBoundary(exit7NarrowSide.x, exit7NarrowSide.z, 0), false);
});

test('rendered exits 5 and 7 keep scaled stair centerlines clear while rails, sidewalls, and back walls block only their height layer', () => {
  const g = new THREE.Group();
  const e = { originX: -3072, originZ: 0, furniture: [] };
  const m = new THREE.MeshLambertMaterial();
  const materials = Object.fromEntries(
    ['pavement', 'cream', 'dark', 'trim', 'clearGlass', 'orange', 'glow', 'leaf', 'hedge'].map((k) => [k, m])
  );
  decorateSurfaceMetroExits(g, e, () => 50, materials, () => {});

  for (const id of ['5', '7']) {
    const exit = SURFACE_METRO_EXITS.find((item) => item.id === id);
    const p = exit.profile;
    const widthScale = p.width / 6.4;
    const laneCenter = -2.15 * widthScale;
    const leftRail = (-2.15 - 0.86) * widthScale;
    const rightRail = (-2.15 + 0.86) * widthScale;
    const leftWall = -p.width / 2 + 0.12;
    const rightWall = p.width / 2 - 0.12;

    // Scaled stair lane centerline stays passable from plinth through landing and descent
    for (let along = -p.approach + 0.05; along <= p.length - 0.2; along += 0.2) {
      const q = pointAt(exit, along, laneCenter);
      const y = 50.1 + surfaceExitOffset(q.x, q.z);
      assert.equal(hitsFurniture(e, q.x, q.z, y), false, `exit ${id} centerline point blocked at along=${along}`);
      if (along <= p.length - 0.7) {
        assert.equal(hitsFurniture(e, q.x, q.z, y, ACTOR_BODY), false, `exit ${id} centerline body blocked at along=${along}`);
      }
    }

    // Both stair rails block at passage height and stay isolated from unrelated height layers
    for (const along of [p.landingLength + 1, (p.landingLength + p.length) / 2, p.length - 1]) {
      for (const railLateral of [leftRail, rightRail]) {
        const rail = pointAt(exit, along, railLateral);
        const y = 50.1 + surfaceExitOffset(rail.x, rail.z);
        assert.equal(hitsFurniture(e, rail.x, rail.z, y), true, `exit ${id} rail should block at along=${along}, lateral=${railLateral}`);
        assert.equal(hitsFurniture(e, rail.x, rail.z, 60), false, `exit ${id} rail must not block above canopy`);
        assert.equal(hitsFurniture(e, rail.x, rail.z, 40), false, `exit ${id} rail must not block below floor`);
      }
    }

    // Both sidewalls block at passage height and stay isolated from unrelated height layers
    for (const along of [1.0, p.length / 2, p.length - 1.0]) {
      for (const wallLateral of [leftWall, rightWall]) {
        const wall = pointAt(exit, along, wallLateral);
        const y = 50.1 + surfaceExitOffset(wall.x, wall.z);
        assert.equal(hitsFurniture(e, wall.x, wall.z, y), true, `exit ${id} sidewall should block at along=${along}, lateral=${wallLateral}`);
        assert.equal(hitsFurniture(e, wall.x, wall.z, 60), false, `exit ${id} sidewall must not block above canopy`);
        assert.equal(hitsFurniture(e, wall.x, wall.z, 40), false, `exit ${id} sidewall must not block below floor`);
      }
    }

    // Back end wall blocks at bottom elevation and stays isolated from unrelated height layers
    const back = pointAt(exit, p.length, laneCenter);
    assert.equal(hitsFurniture(e, back.x, back.z, 50.1 - p.depth), true, `exit ${id} back wall should block`);
    assert.equal(hitsFurniture(e, back.x, back.z, 60), false, `exit ${id} back wall must not block above canopy`);
    assert.equal(hitsFurniture(e, back.x, back.z, 40), false, `exit ${id} back wall must not block below floor`);
  }
});
