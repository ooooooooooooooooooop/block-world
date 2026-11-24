import {createSiteGrading,heritageGradingFields} from '../src/site-grading.mjs';
import {sampleBaseTerrain} from '../src/world.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as T from 'three';
import {signCanvasSize,createSceneSignTexture} from '../src/scene-signs.mjs';
import {createEnvironmentKit} from '../src/environment-objects.mjs';
import {createHeritageKit} from '../src/heritage-kit.mjs';
import {heritageSitesForEntry} from '../src/heritage-sites.mjs';
import {createPixelPalette} from '../src/pixel-surfaces.mjs';
import {sampleTerrain} from '../src/world.mjs';
const read=p=>JSON.parse(readFileSync(new URL('../'+p,import.meta.url),'utf8'));
function documentFixture(){let family='"City Sans", sans-serif';const doc={documentElement:{},defaultView:{getComputedStyle:()=>({getPropertyValue:()=>family})}};doc.createElement=()=>{const c={ownerDocument:doc,width:0,height:0},g={canvas:c,fillRect(){},measureText(text){return{width:String(text).length*parseFloat(this.font.split(' ')[1])};},fillText(){}};c.getContext=()=>g;return c;};return{doc,setFont:value=>family=value};}
function withDocument(fn){const prior=globalThis.document,f=documentFixture();globalThis.document=f.doc;try{fn(f);}finally{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;}}
test('scene sign budgets preserve physical aspect for narrow, broad and very long boards',()=>{
 for(const [w,h]of[[.1,2],[1.2,.3],[3.16,.8],[10.428206,.8],[100,.4]]){const c=signCanvasSize(w,h);assert.ok(c.width<=4096&&c.height<=4096);assert.ok(Math.abs((c.width/c.height)/(w/h)-1)<.03);}
 for(const pair of[[0,1],[1,NaN],[-1,2]])assert.throws(()=>signCanvasSize(...pair),RangeError);
});
test('one scene sign factory fits glyphs uniformly and uses shared font and filtered sRGB',()=>withDocument(({doc,setFont})=>{
 for(const [w,h]of[[3.16,.8],[10.428206,.8]]){const t=createSceneSignTexture('长沙市公共通道',{width:w,height:h,doc});const s=t.userData.sign;assert.ok(Math.abs((s.canvasWidth/s.canvasHeight)/(w/h)-1)<.002);assert.ok(s.fontSize>0&&s.font.includes('City Sans'));assert.ok(s.fontSize*'长沙市公共通道'.length<=s.canvasWidth);assert.equal(t.colorSpace,T.SRGBColorSpace);assert.equal(t.magFilter,T.LinearFilter);assert.equal(t.minFilter,T.LinearMipmapLinearFilter);t.dispose();}
 setFont('"New City Font", sans-serif');const t=createSceneSignTexture('长沙',{width:2,height:.3,doc});assert.match(t.userData.sign.font,/New City Font/);t.dispose();
}));
test('two real source guideposts use aspect-aware labels and cache dimensions and font separately',()=>withDocument(({setFont})=>{
 const rows=read('data/environment-objects.json').objects.filter(o=>o.kind==='guidepost'&&o.tags?.name).slice(0,2).map(r=>({...r,y:20}));assert.equal(rows.length,2);
 const kit=createEnvironmentKit({materialFor:()=>new T.MeshLambertMaterial()}),entry={originX:0,originZ:0,group:new T.Group(),furniture:[]};
 const a=kit.build(entry,rows),labels=[];a.root.traverse(m=>{if(m.material?.userData.sign)labels.push(m);});assert.equal(labels.length,2);
 for(const l of labels){const s=l.material.userData.sign;assert.ok(Math.abs((s.canvasWidth/s.canvasHeight)/(s.width/s.height)-1)<.002);}
 const ordinary=kit.build(entry,[rows[0]]),wide=kit.build(entry,[{...rows[0],dimensions:{width:2.4}}]);assert.notEqual(ordinary.root.children[0].children[0].material,wide.root.children[0].children[0].material);
 setFont('"New City Font", sans-serif');const next=kit.build(entry,[rows[0]]);assert.match(next.root.children[0].children[0].material.userData.sign.font,/New City Font/);kit.dispose();entry.group.traverse(m=>m.geometry?.dispose());
}));
function heritage(key,repeat=1){const d=read('data/chunks/'+key+'.json'),[ix,iz]=key.split('_').map(Number),e={key,ix,iz,originX:ix*1024,originZ:iz*1024,terrain:{...d.terrain,heights:d.terrain.heights.flat()},group:new T.Group(),furniture:[],roads:[],buildings:[]},heightAt=(x,z)=>sampleTerrain(e,x,z),site=heritageSitesForEntry(e,d,read('data/pois.json').records,heightAt)[0],surfaces=createPixelPalette();surfaces.texture('cloth').userData.repeatMetres=repeat;surfaces.texture('stone').userData.repeatMetres=2*repeat;surfaces.texture('soffit').userData.repeatMetres=2*repeat;e.siteGrading=createSiteGrading(heritageGradingFields([site],d),e,(x,z)=>sampleBaseTerrain(e,x,z));const kit=createHeritageKit({surfaces}),made=kit.assemble(site,e,heightAt);return{...made,site,kit,surfaces,dispose(){made.group.traverse(m=>m.geometry?.dispose());kit.dispose();surfaces.dispose();}};}
test('both real heritage signs mount beyond their columns and retain undistorted face glyphs',()=>withDocument(()=>{
 for(const key of['-7_1','-4_1']){const model=heritage(key),labels=[];model.group.traverse(m=>{if(m.userData.signMount)labels.push(m);});assert.equal(labels.length,2);
  for(const l of labels){const s=l.material.userData.sign,m=l.userData.signMount;assert.ok(Math.abs((s.canvasWidth/s.canvasHeight)/(s.width/s.height)-1)<.002);assert.ok(m.boardBack>m.supportFace+.024);assert.equal(m.axis,key==='-7_1'?'u':'v');assert.ok(Math.abs(m.axis==='u'?l.position.x:l.position.z)>m.boardBack);}
  assert.equal(labels[0].material,labels[1].material);model.dispose();}
}));
function topDensity(mesh){const p=mesh.geometry.attributes.position,n=mesh.geometry.attributes.normal,u=mesh.geometry.attributes.uv;for(let i=0;i<p.count;i+=3)if(n.getY(i)>.9){const physical=Math.hypot(p.getX(i)-p.getX(i+1),p.getZ(i)-p.getZ(i+1));if(physical>1e-5)return Math.hypot(u.getX(i)-u.getX(i+1),u.getY(i)-u.getY(i+1))*mesh.material.map.image.width/physical;}throw Error('Missing horizontal sample');}
test('one palette scale revision reaches actual timber and stone components in both real heritage assemblies',()=>withDocument(()=>{
 for(const key of['-7_1','-4_1']){const a=heritage(key,1),b=heritage(key,2),parts=m=>{const out=[];m.group.traverse(o=>{if(o.material?.map?.isTexture&&['cloth','stone'].includes(o.material.map.userData.pixelSurface))out.push(o);});return out;};const x=parts(a),y=parts(b);assert.ok(x.length>0);assert.equal(x.length,y.length);
  for(let i=0;i<x.length;i++){assert.ok(Math.abs(topDensity(x[i])-32)<1e-4);assert.ok(Math.abs(topDensity(y[i])-16)<1e-4);assert.deepEqual(x[i].geometry.attributes.position.array,y[i].geometry.attributes.position.array);}for(const roof of a.group.children.filter(o=>Array.isArray(o.material))){const other=b.group.getObjectByName(roof.name);for(const [g,group]of roof.geometry.groups.entries()){const density=(mesh)=>{const range=mesh.geometry.groups[g],p=mesh.geometry.attributes.position,u=mesh.geometry.attributes.uv;for(let j=range.start;j<range.start+range.count;j+=3){const d=Math.hypot(p.getX(j)-p.getX(j+1),p.getZ(j)-p.getZ(j+1));if(d>1e-5)return Math.hypot(u.getX(j)-u.getX(j+1),u.getY(j)-u.getY(j+1))*mesh.material[g].map.image.width/d;}};assert.ok(Math.abs(density(roof)-32)<1e-4);assert.ok(Math.abs(density(other)-(g===0?32:16))<1e-4);}}a.group.traverse(o=>{if(o.material?.map?.isTexture&&o.material.map.userData.pixelSurface==='paving')assert.ok(Math.abs(topDensity(o)-16)<1e-4);});assert.deepEqual(a.evidence.platform,b.evidence.platform);a.dispose();b.dispose();}
}));
