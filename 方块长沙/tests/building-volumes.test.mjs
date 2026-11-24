import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveBuildingDimensions} from '../src/building-dimensions.mjs';
import {resolveBuildingAsset} from '../src/building-assets.mjs';
import {createBuildingGeometry,createBuildingKit} from '../src/building-facade.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {hitsBuilding} from '../src/world.mjs';
const shape=[[0,0],[16,0],[16,12],[0,12],[0,0]],entry={originX:0,originZ:0};
const source={id:'123',height:30,heightSource:'height-tag',heightProvenance:{rawHeightTag:'30',normalizedHeightMeters:30},
  polygon:shape,assetSource:{key:'way/123',tags:{building:'retail',height:'30','building:levels':'10'}}};
const band=(minHeight,maxHeight)=>({...source,volumeBounds:{minHeight,maxHeight},facadeBounds:{minHeight:0,maxHeight:30},facadeFootprint:{polygon:shape},structure:{id:`way/123:${minHeight}-${maxHeight}`,role:'part'}});

test('a solid band keeps the source top/floors and has its own actual mesh/collision bounds',()=>{
 const b=band(9,24),d=resolveBuildingDimensions(b),g=createBuildingGeometry(b,entry,d).geometry;
 g.computeBoundingBox();assert.equal(d.heightMeters,30);assert.equal(d.levels,10);assert.equal(d.sourceHeightMeters,30);
 assert.equal(d.geometryTopMeters,24);assert.equal(g.boundingBox.min.y,9);assert.equal(g.boundingBox.max.y,24);
 const c={polygon:shape,minY:50+d.minHeightMeters,maxY:50+d.geometryTopMeters};
 assert.equal(hitsBuilding(c,8,6,50),false);assert.equal(hitsBuilding(c,8,6,60),true);assert.equal(hitsBuilding(c,8,6,75),false);g.dispose();
});

test('splitting a facade into height bands does not restart all floors or UV origin',()=>{
 const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces});
 const make=b=>{const d=resolveBuildingDimensions(b),g=createBuildingGeometry(b,entry,d).geometry;return kit.create(b,g,50,entry,d);};
 const lower=make(band(0,9)),upper=make(band(9,30));
 assert.equal(lower.userData.building.upperFloorHeight,upper.userData.building.upperFloorHeight);
 assert.equal(lower.userData.building.floorCount,10);assert.equal(upper.userData.building.floorCount,10);
 assert.equal(upper.userData.building.minHeightMeters,9);assert.equal(upper.userData.building.facadeMinHeightMeters,0);
 const wallUV=mesh=>{const {position:p,normal:n,uv:u}=mesh.geometry.attributes,out=new Map();for(let i=0;i<p.count;i++)if(Math.abs(p.getY(i)-9)<1e-5&&Math.abs(n.getY(i))<.1)out.set([p.getX(i),p.getY(i),p.getZ(i),n.getX(i),n.getZ(i)].join(','),[u.getX(i),u.getY(i)]);return out;};
 const lo=wallUV(lower),hi=wallUV(upper);let shared=0;
 for(const [key,value]of lo)if(hi.has(key)){shared++;assert.deepEqual(hi.get(key),value);}
 assert.ok(shared>=4);lower.geometry.dispose();upper.geometry.dispose();kit.dispose();surfaces.dispose();
});

test('a part semantic selects its family without overwriting original tags',()=>{
 const b={...source,assetSource:{key:'way/part',tags:{'building:part':'roof'}}};
 assert.equal(resolveBuildingAsset(b).family,'shelter');assert.equal(b.assetSource.tags.building,undefined);
});

test('invalid derived solids fail instead of silently changing source dimensions',()=>{
 assert.throws(()=>resolveBuildingDimensions(band(9,40)),/Invalid derived/);
 assert.throws(()=>resolveBuildingDimensions(band(9,9)),/Invalid derived/);
 const high={...source,height:452,assetSource:{key:'way/high',tags:{building:'office',height:'452'}},heightProvenance:{rawHeightTag:'452',normalizedHeightMeters:452},volumeBounds:{minHeight:350,maxHeight:452},facadeBounds:{minHeight:0,maxHeight:452}};
 const d=resolveBuildingDimensions(high);assert.equal(d.heightMeters,452);assert.equal(d.geometryTopMeters,452);assert.equal(d.sourceHeightMeters,452);
});
