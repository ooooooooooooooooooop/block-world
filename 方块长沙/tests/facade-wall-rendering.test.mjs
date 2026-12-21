import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {buildingSolidFootprint,createBuildingGeometry,createBuildingKit} from '../src/building-facade.mjs';
import {BUILDING_SURFACE as SURFACE} from '../src/building-roofs.mjs';
import {createDistrictFacadeContext,encodeOfficeSeed,evaluateFacadeDetail,unpackFacadeVertexMetadata,FACADE_NIGHT_CLASS,fnv1a24} from '../src/building-facade-look.mjs';
import {resolveBuildingDimensions} from '../src/building-dimensions.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {mergeStaticMeshes} from '../src/world.mjs';
import {WUYI} from '../src/wuyi-data.mjs';
import {IFS_STREET_RETAIL} from '../src/wuyi-retail.mjs';
import {retailEdgeForSpan} from '../src/retail-frontage.mjs';
import {wallAlong,wallPoint} from '../src/facade-wall-plan.mjs';
const entry={originX:0,originZ:0},near=(a,b)=>assert.ok(Math.abs(a-b)<1e-5,`${a} != ${b}`);
function record(width=13.83,depth=9.17){return {id:'source',height:18,polygon:[[0,0],[width,0],[width,depth],[0,depth],[0,0]],assetSource:{key:'way/source',tags:{building:'apartments','building:levels':'6'}}};}
function make(b,kit){const d=resolveBuildingDimensions(b),g=createBuildingGeometry(b,entry,d).geometry;return kit.create(b,g,0,entry,d);}
function ray(mesh,x,y){mesh.updateMatrixWorld();return new THREE.Raycaster(new THREE.Vector3(x,y,-2),new THREE.Vector3(0,0,1),0,5).intersectObject(mesh)[0];}

test('district flat roofs carry their negative slot and world-aligned UV across chunk origins',()=>{
  const surfaces=createPixelPalette();
  const districtContext=createDistrictFacadeContext({districts:[{id:'1',name:'岳麓区',
    polygons:[{polygon:[[990,0],[1060,0],[1060,50],[990,50]],holes:[]}]}]});
  const kit=createBuildingKit({surfaces,enhancedFacades:true,facadeLookOptions:{districtContext}});
  const ring=(lo,hi)=>[[lo,20],[hi,20],[hi,32],[lo,32],[lo,20]];
  const base={id:'campus-seam',height:12,sourceFootprint:{polygon:ring(1000,1050)},
    assetSource:{key:'way/campus-seam',tags:{building:'school'}}};
  for(const [lo,hi,originX] of [[1000,1024,0],[1024,1050,1024]]){
    const building={...base,polygon:ring(lo,hi)},chunk={originX,originZ:16};
    const mesh=kit.create(building,createBuildingGeometry(building,chunk).geometry,0,chunk);
    const {position,color,uv,surfaceRole}=mesh.geometry.attributes;
    assert.equal(mesh.userData.building.facadeLook.swatch,13);
    let roofVertices=0;
    for(let i=0;i<position.count;i++){
      if(surfaceRole.getX(i)!==SURFACE.ROOF)continue;
      assert.equal(color.getY(i),-1);
      assert.equal(color.getZ(i),-13);
      near(uv.getX(i),(position.getX(i)+originX)/4);
      near(uv.getY(i),(position.getZ(i)+chunk.originZ)/4);
      roofVertices++;
    }
    assert.ok(roofVertices>0);
    mesh.geometry.dispose();
  }
  kit.dispose();surfaces.dispose();
});

test('district microtexture stays within six percent and fades before undersampling',()=>{
  const probes=[[10,0.25,0],[11,0.125,1/12],[12,0.25,0.5],[13,0.55,1/3],
    [14,0.55,0.86],[15,0.375,0.5]];
  const metadata={wallSeed:12,nightClass:FACADE_NIGHT_CLASS.OFFICE,topFloorCount:4};
  for(const [swatch,u,v] of probes){
    const sample={u,v,metadata:{...metadata,swatch}};
    near(evaluateFacadeDetail(sample).wall,0.94);
    near(evaluateFacadeDetail({...sample,fw:[0.6,0.6]}).wall,1);
  }
  near(evaluateFacadeDetail({u:4,roofMarker:-1,roofSwatch:12}).roof,0.94);
  near(evaluateFacadeDetail({u:4,fw:[0.2,0],roofMarker:-1,roofSwatch:12}).roof,1);
  const night={u:0.5,v:0.5,bays:5,cityNightGlow:1,glassAlpha:1};
  const before=evaluateFacadeDetail({...night,metadata:{...metadata,swatch:7}});
  const after=evaluateFacadeDetail({...night,metadata:{...metadata,swatch:12}});
  assert.ok(before.emissive.some(channel=>channel>0));
  after.emissive.forEach((channel,i)=>near(channel,before.emissive[i]*0.85));
});

test('办公楼和屋顶沿用原图元及缓冲布局，分块接缝共享楼栋种子和墙段种子',()=>{
  const surfaces=createPixelPalette();
  const legacy=createBuildingKit({surfaces}),enhanced=createBuildingKit({surfaces,enhancedFacades:true});
  const outline=[[1000,20],[1050,20],[1050,32],[1000,32],[1000,20]];
  const base={id:'office-seam',height:42,sourceFootprint:{polygon:outline},
    assetSource:{key:'way/office-seam',tags:{building:'office','building:levels':'12'}}};
  const seam=new Set();
  for(const [lo,hi,originX] of [[1000,1024,0],[1024,1050,1024]]){
    const b={...base,polygon:[[lo,20],[hi,20],[hi,32],[lo,32],[lo,20]]};
    const origin={originX,originZ:0},d=resolveBuildingDimensions(b),source=structuredClone(b);
    const build=kit=>kit.create(b,createBuildingGeometry(b,origin,d).geometry,0,origin,d);
    const a=build(legacy),m=build(enhanced),before=a.geometry.attributes,after=m.geometry.attributes;
    assert.deepEqual(b,source);
    assert.equal(m.geometry.index,a.geometry.index);
    assert.equal(m.geometry.groups.length,a.geometry.groups.length);
    assert.deepEqual(Object.keys(before),Object.keys(after));
    for(const key of Object.keys(before)){
      assert.equal(after[key].array.byteLength,before[key].array.byteLength,key);
      if(key!=='color')assert.deepEqual(after[key].array,before[key].array,key);
    }
    for(const key of ['cityEmissiveMap','cityAtlasRows'])assert.equal(m.material.userData[key].value,a.material.userData[key].value);
    assert.equal(m.material.map,a.material.map);
    const solid=g=>buildingSolidFootprint(g,{building:b,dimensions:d,baseElevation:0});
    assert.deepEqual(solid(m.geometry),solid(a.geometry));
    const {position:p,surfaceRole:role,color:c}=after;
    let roofTriangles=0,wallTriangles=0,foundSeam=false;
    for(let i=0;i<p.count;i+=3){
      if(role.getX(i)===SURFACE.ROOF){
        roofTriangles++;
        for(let j=i;j<i+3;j++){
          assert.equal(role.getX(j),SURFACE.ROOF);
          assert.equal(c.getY(j),-1);
          assert.equal(c.getX(j),before.color.getX(j));
          assert.equal(c.getZ(j),before.color.getZ(j));
        }
      }else if(role.getX(i)===SURFACE.WALL){
        wallTriangles++;
        for(let j=i;j<i+3;j++)assert.equal(c.getX(j),encodeOfficeSeed(fnv1a24(base.assetSource.key),true));
        if([i,i+1,i+2].some(j=>p.getX(j)+originX===1024&&p.getZ(j)===20)){
          const marker=[c.getX(i),c.getY(i)].join(',');
          if(originX===0)seam.add(marker);
          else assert.ok(seam.has(marker));
          foundSeam=true;
        }
      }
    }
    assert.ok(roofTriangles&&wallTriangles&&foundSeam);
    a.geometry.dispose();m.geometry.dispose();
  }
  enhanced.dispose();legacy.dispose();surfaces.dispose();
});

test('分层、架空和未切墙各自保留保护口径，无效墙元数据不写办公室标记',()=>{
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces,enhancedFacades:true});
  const base=record(17,12);
  base.height=42;
  base.assetSource.tags={building:'office','building:levels':'12'};
  const cases=[
    [{...base,assetSource:{...base.assetSource,tags:{...base.assetSource.tags,'roof:colour':'red'}}},0,false,false],
    [{...base,assetSource:{...base.assetSource,tags:{...base.assetSource.tags,'building:material':'brick'}}},0,false,true],
    [{...base,assetSource:{...base.assetSource,tags:{...base.assetSource.tags,'min_height':'6'}}},-1,true,false],
    [{id:'unsplit-roof',height:21,polygon:base.polygon},-2,false,false],
    [{...base,assetSource:{...base.assetSource,tags:{...base.assetSource.tags,'building:levels':'32768'}}},-1,false,false],
  ];
  for(const [b,roofMarker,crown,protectedWall] of cases){
    const m=make(b,kit),{surfaceRole:role,color:c,uv,position:p}=m.geometry.attributes;
    const look=m.userData.building.facadeLook;
    assert.equal(look.protected,protectedWall);
    let roof=0,wall=0;
    for(let i=0;i<role.count;i++){
      if(role.getX(i)===SURFACE.ROOF){
        roof++;
        roofMarker?assert.equal(c.getY(i),roofMarker):assert.ok(c.getY(i)>0);
        if(roofMarker===-2){near(uv.getX(i),p.getX(i)/4);near(uv.getY(i),p.getZ(i)/4);}
      }else if(role.getX(i)===SURFACE.WALL){
        wall++;
        const meta=unpackFacadeVertexMetadata(c.getX(i),c.getY(i),c.getZ(i));
        if(meta?.nightClass===FACADE_NIGHT_CLASS.OFFICE&&!protectedWall){
          assert.equal(c.getX(i),encodeOfficeSeed(look.seed,crown));
          if(crown)assert.equal(meta.hasGroundFloor,false);
        }else assert.equal(c.getX(i),1);
      }else{
        assert.ok(c.getX(i)>0&&c.getY(i)>=0&&c.getZ(i)>0);
      }
    }
    assert.ok(roof&&wall);
    m.geometry.dispose();
  }
  kit.dispose();surfaces.dispose();
});

test('real interpolated wall UVs reserve both corners and fit whole bays on ground and upper floors without extra triangles',()=>{
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),b=record(),m=make(b,kit),wall=m.userData.building.wallLayouts.find(w=>w.a[1]===0&&w.b[1]===0);
  for(const y of [1.7,8]){
    assert.ok(ray(m,.1,y).uv.x<0);assert.ok(ray(m,13.73,y).uv.x>wall.count);
    for(let i=0;i<wall.count;i++)near(ray(m,wall.start+(i+.5)*wall.pitch,y).uv.x,i+.5);
  }
  assert.equal(m.geometry.attributes.facadeBays.count,m.geometry.attributes.position.count);
  assert.ok([...m.geometry.attributes.facadeBays.array].includes(wall.count));
  m.geometry.computeBoundingBox();near(m.geometry.boundingBox.max.y,18);
  m.geometry.dispose();kit.dispose();surfaces.dispose();
});
test('tiny wall returns retain solid wall texture coordinates and source roof/foundation roles remain independent',()=>{
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),m=make(record(.9),kit);
  near(ray(m,.45,1.7).uv.x,0);near(ray(m,.45,8).uv.x,0);
  const role=m.geometry.attributes.surfaceRole,bays=m.geometry.attributes.facadeBays;
  for(let i=0;i<role.count;i++)if(role.getX(i)!==0)assert.equal(bays.getX(i),-1);
  m.geometry.dispose();kit.dispose();surfaces.dispose();
});
test('static batching preserves per-wall bay bounds and all aligned surface attributes',()=>{
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),group=new THREE.Group(),a=make(record(13.83),kit),b=make(record(27.6),kit);
  const expandBays=geom=>{const attr=geom.attributes.facadeBays;if(!geom.index)return [...attr.array];const out=[];for(let i=0;i<geom.index.count;i++)out.push(attr.array[geom.index.getX(i)]);return out;};
  b.position.x=25;group.add(a,b);const expected=[...expandBays(a.geometry),...expandBays(b.geometry)];
  mergeStaticMeshes(group,a.material);assert.equal(group.children.length,1);const g=group.children[0].geometry;
  assert.deepEqual(expandBays(g),expected);
  for(const attr of ['normal','uv','color','facadeTile','facadeBays','surfaceRole'])assert.equal(g.attributes[attr].count,g.attributes.position.count);
  g.dispose();kit.dispose();surfaces.dispose();
});
test('different real IFS tenants use shared metre wall coordinates without shifting factual source spans',()=>{
  for(const retail of IFS_STREET_RETAIL.filter(r=>['ifs-zegna','ifs-hermes'].includes(r.id))){
    const edge=retailEdgeForSpan(WUYI.features['527545435'].polygon,retail.sourceSpan),along=(edge.from+edge.to)*edge.length/2;
    const p=wallPoint(edge,along);near(wallAlong(edge,...p),along);
    const s=retail.sourceSpan;near(p[0],s.a[0]+(s.b[0]-s.a[0])*(s.from+s.to)/2);near(p[1],s.a[1]+(s.b[1]-s.a[1])*(s.from+s.to)/2);
    assert.ok(retail.source&&retail.facadeVersion&&retail.tenant);
  }
});
test('the actual factory keeps textured windows continuous across short curved facets',()=>{
  const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),ring=Array.from({length:32},(_,i)=>[5*Math.cos(i*Math.PI/16),5*Math.sin(i*Math.PI/16)]);
  const m=make({...record(),polygon:ring},kit),g=m.geometry,us=[];
  for(let i=0;i<g.attributes.position.count;i++)if(g.attributes.surfaceRole.getX(i)===0&&g.attributes.facadeBays.getX(i)>0&&Math.hypot(g.attributes.position.getX(i)-5,g.attributes.position.getZ(i))<1e-5)us.push(g.attributes.uv.getX(i));
  assert.ok(us.length>=4);assert.ok(us.every(u=>Math.abs(u-4.5)<1e-5));assert.ok(m.userData.building.wallLayouts.every(w=>w.runClosed&&w.count===9));
  g.dispose();kit.dispose();surfaces.dispose();
});
