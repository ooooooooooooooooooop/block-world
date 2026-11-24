// Always export from the real source chunk and actual runtime shell assembler.
import {readFile,writeFile} from 'node:fs/promises';
import {APPLE_RETAIL} from '../src/wuyi-place.mjs';
import {IFS_STREET_RETAIL} from '../src/wuyi-retail.mjs';
import {IFS_LEVELS} from '../src/wuyi-levels.mjs';
import {bindRetailLevels,levelElevation} from '../src/building-levels.mjs';
import {retailEdgeAt,retailEdgeForSpan,composeRetailShell} from '../src/retail-frontage.mjs';
const root=new URL('../',import.meta.url),data=JSON.parse(await readFile(new URL('data/chunks/-3_0.json',root),'utf8'));
const polygon=data.buildings.find(b=>String(b.id)==='527545435').polygon;
const edge=retailEdgeAt(polygon,APPLE_RETAIL.anchor,APPLE_RETAIL.width,APPLE_RETAIL.outward);
const requests=[{edge,record:bindRetailLevels({...APPLE_RETAIL,from:edge.from,to:edge.to},IFS_LEVELS)},
 ...IFS_STREET_RETAIL.map(r=>{const edge=retailEdgeForSpan(polygon,r.sourceSpan);return{edge,record:bindRetailLevels({...r,from:edge.from,to:edge.to},IFS_LEVELS)};})];
const shell=composeRetailShell(polygon,requests,{baseElevation:0,ceilingHeight:levelElevation(IFS_LEVELS,'L5'),floorAt:()=>0});
const destination=process.argv[2]??'data/authoring/indoor-network-r36';
// The public space belongs to the whole source assembly, not just the podium
// renderer. Retain exact host outlines so stale bindings fail at consumption.
const assemblyMembers=data.buildings.filter(b=>['527545451','527545453'].includes(String(b.id))).map(b=>({hostId:String(b.id),sourceKey:b.assetSource.key,polygon:b.polygon,holes:b.holes??[]}));
await writeFile(new URL(`${destination}/retail-shell-input.json`,root),JSON.stringify({buildingId:'527545435',polygon,levelSchedule:IFS_LEVELS.points,volumes:shell.volumes,frontages:shell.frontages,assemblyMembers},null,2)+'\n');
console.log(JSON.stringify({shellVariants:shell.volumes.length}));
