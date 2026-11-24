import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {SCENIC_COMPOUNDS,compoundRoadProfile} from '../src/scenic-compounds.mjs';import {roadCrossSection,roadPedestrianLayout} from '../src/road-sections.mjs';import {regionContains} from '../src/surface-openings.mjs';
const input=JSON.parse(fs.readFileSync('data/authoring/historic-streets-r131/layout.json')),sites=SCENIC_COMPOUNDS.sites,street=id=>sites.find(s=>s.id===id),raw=k=>JSON.parse(fs.readFileSync('data/chunks/'+k+'.json'));
test('historic street instances retain all exact source footprints and separate point from district identity',()=>{
 for(const id of ['taiping-historic-street','jiayi-front','chaozong-historic-street']){const s=street(id);assert.ok(s);assert.equal(s.publicInterior,false);for(const key of s.sourceKeys){const b=input.sourceBuildings[key],source=b.sourceFootprint??b;assert.ok(source);const map=s.buildingRegions.find(r=>r.polygon.length===source.polygon.length&&r.polygon.every((p,i)=>Math.hypot(p[0]-source.polygon[i][0],p[1]-source.polygon[i][1])<.000001));assert.ok(map,key);}}
 const j=street('jiayi-front');assert.equal(j.objectId,'osm:node/8263101817');assert.equal(j.sourceKeys.length,1);assert.ok(regionContains(j.sourceRegion,-3300.104,435.095));assert.equal(street('taiping-historic-street').objectId,'osm:way/445814171');assert.equal(street('chaozong-historic-street').objectId,'osm:way/185145060');
});
test('authored street width and stone surface enter the same road cross section without source mutation',()=>{
 for(const [chunk,id,width]of [['-4_0','445814171',7],['-4_-1','185145060',9],['-3_-1','185145060',9]]){const source=raw(chunk).roads.find(r=>r.id===id),before=structuredClone(source),road=compoundRoadProfile(source),section=roadCrossSection(road);assert.equal(section.width,width);assert.equal(section.bands[0].profile.texture,'paving');assert.equal(road.surface,'sett');assert.deepEqual(source,before);assert.deepEqual(road.sourceClaims.widthProvenance,source.widthProvenance);assert.equal(road.widthProvenance.independentMeasurement,false);}
 const profiled=compoundRoadProfile(raw('-4_0').roads.find(r=>r.id==='445814171'));assert.equal(roadCrossSection(profiled).bands[0].profile.basis,'reference-street-profile');
 const untouched=raw('-4_0').roads.find(r=>r.id!=='445814171'&&!input.sourceObjects.some(s=>s.key==='way/'+r.id));assert.equal(compoundRoadProfile(untouched),untouched);
});
test('north stone gate has no wall or column across its central full-body entrance',()=>{
 const s=street('taiping-historic-street'),f=s.claims.gate.frame,y=s.baseY+1.7,point=(u,v)=>[f.centre[0]+f.u[0]*u+f.v[0]*v,f.centre[1]+f.u[1]*u+f.v[1]*v];
 for(let u=-2.7;u<2.8;u+=.2)for(let v=-2;v<2.1;v+=.2){const p=point(u,v);assert.ok(!s.shells.some(w=>w.from<y&&w.to>y&&w.regions.some(r=>regionContains(r,...p))));assert.ok(!s.columns.some(c=>c.from<y&&c.to>y&&Math.hypot(c.point[0]-p[0],c.point[1]-p[1])<c.radius+.4));}
 assert.equal(s.claims.gate.key,'way/1382705166');assert.equal(s.roofs.filter(r=>r.sourceKey==='way/1382705166').length,3);
});
test('church reconstruction has three visual window bands and one ground datum, with no invented tower or upper access',()=>{
 const s=street('chaozong-historic-street'),c=s.claims.church;assert.equal(c.sourceKey,'way/1262659651');assert.equal(c.visualLevels,3);assert.equal(c.publicUpperFloors,0);assert.equal(s.floors.filter(f=>f.id==='church-ground').length,1);assert.ok(s.roofs.some(r=>r.sourceKey===c.sourceKey&&r.ridge));assert.ok(s.paths.find(p=>p.id==='church-threshold').points.every(p=>p.outdoor));assert.ok(!s.extras.length);
});
test('both source street endpoints are independently public entrances and the memorial screen overrides house windows',()=>{
 for(const id of['taiping-historic-street','chaozong-historic-street']){const s=street(id),main=s.paths[0],opposite=s.paths.find(p=>p.id==='opposite-main-entrance');assert.equal(main.role,'entrance');assert.equal(opposite.role,'entrance');assert.deepEqual(opposite.points[0].point,main.points.at(-1).point);assert.ok(opposite.points.every(p=>p.outdoor));}
 const s=street('jiayi-front'),front=Math.min(...s.sourceRegion.polygon.map(p=>p[0]));assert.ok(s.windows.every(w=>w.point[0]>front+1||w.role==='wood'&&w.width===3.9));assert.ok(s.roofs.some(r=>r.id==='jiayi-door-cap'&&r.profile));assert.equal(s.floors.length,1);
 const z=street('chaozong-historic-street').paths.find(p=>p.sourceKey==='way/1523744481'),source=input.sourceObjects.find(p=>p.key===z.sourceKey);assert.equal(z.sourceDirection,'reversed-to-main-street');assert.deepEqual(z.points.map(p=>p.point),source.polygon.slice().reverse());
});
