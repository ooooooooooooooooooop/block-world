import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {readFileSync} from 'node:fs';
import {facadeAtlasPixels,BUILDING_ASSETS} from '../src/building-assets.mjs';
import {BUILDING_MATERIAL_DEFAULTS,resolveBuildingMaterials,createBuildingMaterialPalette} from '../src/building-materials.mjs';
import {createBuildingGeometry,createBuildingKit} from '../src/building-facade.mjs';
import {resolveBuildingDimensions} from '../src/building-dimensions.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {mergeStaticMeshes} from '../src/world.mjs';
const fixture=tags=>({id:'roles',height:18,polygon:[[0,0],[18,0],[18,12],[0,12]],assetSource:{key:'way/fixture',tags:{building:'school',...tags}}});
test('role layers partition every original pixel and gutter without changing the atlas or alpha',()=>{
 const a=facadeAtlasPixels(),b=facadeAtlasPixels({separateRoles:true});assert.deepEqual(a.data,b.data);
 for(let at=0;at<a.data.length;at+=4){let occupied=0;for(let r=0;r<4;r++){const i=r*a.data.length+at;if(b.roleData[i+3]){occupied++;assert.deepEqual([...b.roleData.slice(i,i+4)],[...a.data.slice(at,at+4)]);}else assert.deepEqual([...b.roleData.slice(i,i+4)],[0,0,0,0]);}assert.equal(occupied,1);}
 assert.equal(b.references.length,24);
 const palette=createPixelPalette(),roles=palette.texture('buildingRoles');assert.ok(roles.isDataArrayTexture);assert.equal(roles.image.depth,4);assert.equal(roles.colorSpace,THREE.SRGBColorSpace);palette.dispose();
});
test('literal and named source colours, material estimates and unknown values retain their distinct evidence',()=>{
 const b=fixture({'building:material':'brick','building:colour':'#aBc','roof:colour':'red'}),snapshot=JSON.stringify(b),m=resolveBuildingMaterials(b);
 assert.equal(m.roles.wall.colour,'#aabbcc');assert.equal(m.roles.wall.colourSource.interpretation,'literal sRGB hex');assert.equal(m.roles.wall.materialSource.source,'https://www.openstreetmap.org/way/fixture');assert.equal(m.roles.roof.colourSource.interpretation,'named colour estimate');assert.equal(m.roles.glass.colour,null);assert.equal(m.roles.frame.colour,null);assert.equal(m.roles.wall.colourSource.observedAt,null);assert.equal(JSON.stringify(b),snapshot);
 const brick=resolveBuildingMaterials(fixture({'building:material':'红砖'}));assert.equal(brick.roles.wall.colour,BUILDING_MATERIAL_DEFAULTS.brick.colour);assert.equal(brick.roles.wall.colourSource.state,'authored-default');assert.equal(brick.roles.wall.materialSource.rawValue,'红砖');
 const unknown=resolveBuildingMaterials(fixture({'building:material':'hard','roof:colour':'purple-ish'}));assert.equal(unknown.unresolvedInputs.length,2);assert.equal(unknown.roles.wall.colour,null);assert.equal(unknown.roles.roof.colour,null);
});
test('role overrides require provenance and valid dates, record conflicts and leave the other roles independent',()=>{
 const b=fixture({'building:colour':'#aa0000'});b.materialRoles={wall:{colour:'#eeeeee',colourSource:{state:'reference-estimate',source:'facade photo',observedAt:'2026-10-20'}},glass:{colour:'#5288a0',colourSource:{state:'reference-estimate',source:'glazing photo'}}};const m=resolveBuildingMaterials(b);
 assert.equal(m.conflicts.length,1);assert.equal(m.conflicts[0].previous,'#aa0000');assert.equal(m.roles.glass.colour,'#5288a0');assert.equal(m.roles.roof.colour,null);assert.equal(m.roles.wall.colourSource.observedAt,'2026-10-20');
 for(const materialRoles of [{wall:{colour:'#fff'}},{glass:{colour:'bad',colourSource:{state:'authored-default'}}},{wall:{colour:'#fff',colourSource:{state:'reference-estimate',source:'x',observedAt:'yesterday'}}},{windows:{}}])assert.throws(()=>resolveBuildingMaterials({...b,materialRoles}),RangeError);
 const changed={...fixture({'building:material':'brick'}),materialRoles:{wall:{material:'hard',materialSource:{state:'source-claim',source:'fixture'}}}};assert.equal(resolveBuildingMaterials(changed).roles.wall.colour,null);assert.ok(resolveBuildingMaterials(changed).unresolvedInputs.length);
});
test('chunk batching keeps different building palettes in Uint16 storage and preserves original role/UV channels',()=>{
 const surfaces=createPixelPalette(),kit=createBuildingKit({surfaces}),entry={originX:0,originZ:0},group=new THREE.Group();
 for(const tags of [{'building:material':'brick'},{'building:material':'cement_block'}]){const b=fixture(tags),d=resolveBuildingDimensions(b);group.add(kit.create(b,createBuildingGeometry(b,entry,d).geometry,0,entry,d));}
 const expand=(geom,name)=>{const a=geom.attributes[name];if(!geom.index)return [...a.array];const out=[],idx=geom.index,item=a.itemSize;for(let i=0;i<idx.count;i++){const base=idx.getX(i)*item;for(let k=0;k<item;k++)out.push(a.array[base+k]);}return out;};
 const expected={};for(const name of ['facadePalette','facadeTile','facadeBays','surfaceRole','uv'])expected[name]=group.children.flatMap(m=>expand(m.geometry,name));mergeStaticMeshes(group,group.children[0].material);assert.equal(group.children.length,1);const geometry=group.children[0].geometry;
 for(const [name,values]of Object.entries(expected))assert.deepEqual(expand(geometry,name),values);assert.equal(geometry.attributes.facadePalette.array.constructor,Uint16Array);assert.equal(new Set(geometry.attributes.facadePalette.array).size,2);geometry.dispose();kit.dispose();surfaces.dispose();
});
test('linear factors hit the modal pigment and separate walls, windows, roofs and plinths; table growth keeps earlier indices',()=>{
 const pixels=facadeAtlasPixels({separateRoles:true}),palette=createBuildingMaterialPalette({pixels}),input=resolveBuildingMaterials(fixture({'building:colour':'#b86c48','roof:colour':'#3366aa'}));
 const index=palette.register(input,'civic'),initial=palette.uniform.value,read=(zone,r)=>[...palette.uniform.value.image.data.slice((index*16+zone*4+r)*4,(index*16+zone*4+r)*4+3)];
 assert.deepEqual(read(1,1),[1,1,1]);assert.deepEqual(read(1,2),[1,1,1]);const factor=read(1,0),reference=pixels.references[BUILDING_ASSETS.profiles.civic.index*3+1][0],c=new THREE.Color().setRGB(...reference.map(v=>v/255),THREE.SRGBColorSpace);c.r*=factor[0];c.g*=factor[1];c.b*=factor[2];assert.equal(c.getHexString(),'b86c48');
 assert.notDeepEqual(read(2,3),read(3,3));const old=[...initial.image.data.slice(index*64,index*64+64)];let disposed=0;initial.addEventListener('dispose',()=>disposed++);
 for(let i=0;i<40;i++)palette.register(resolveBuildingMaterials(fixture({'building:colour':`#${(0x102030+i).toString(16)}`})),'civic');assert.equal(disposed,1);assert.deepEqual([...palette.uniform.value.image.data.slice(index*64,index*64+64)],old);assert.equal(palette.register(input,'civic'),index);palette.dispose();assert.throws(()=>palette.register(input),/disposed/);
});
test('two real material source categories consume one palette/material and a common revision reaches multiple instances without geometry changes',()=>{
 const chunk=JSON.parse(readFileSync(new URL('../data/chunks/-2_-1.json',import.meta.url))),entry={originX:-2048,originZ:-1024},selected=['1423808191','1423808195','1423904607','1423808197'].map(id=>chunk.buildings.find(b=>String(b.id)===id));assert.ok(selected.every(Boolean));
 const surfaces=createPixelPalette(),normal=createBuildingKit({surfaces}),revised=createBuildingKit({surfaces,materialDefaults:{...BUILDING_MATERIAL_DEFAULTS,brick:{colour:'#c08c78'},cement_block:{colour:'#c4c5c1'}}});let shared;
 for(const b of selected){const d=resolveBuildingDimensions(b),make=kit=>kit.create(b,createBuildingGeometry(b,entry,d).geometry,0,entry,d),a=make(normal),c=make(revised);assert.equal(a.material,shared??a.material);shared=a.material;assert.equal(a.geometry.attributes.facadePalette.array.constructor,Uint16Array);assert.equal(a.geometry.attributes.facadePalette.count,a.geometry.attributes.position.count);assert.notEqual(a.userData.building.materialRoles.roles.wall.colour,c.userData.building.materialRoles.roles.wall.colour);
  for(const attr of ['position','normal','uv','surfaceRole','facadeTile','facadeBays','color'])assert.deepEqual(a.geometry.attributes[attr].array,c.geometry.attributes[attr].array);assert.equal(a.userData.building.materialRoles.roles.wall.materialSource.state,'source-claim');a.geometry.dispose();c.geometry.dispose();
 }normal.dispose();revised.dispose();surfaces.dispose();
});
