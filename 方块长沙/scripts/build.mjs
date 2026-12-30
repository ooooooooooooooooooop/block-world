import {cp,mkdir,mkdtemp,rename,lstat,readFile,writeFile,readdir,rm,stat} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {parseArgs} from 'node:util';
import {createCityContext,loadCityPack,parseEnabledCities} from '../src/city-context.mjs';
import {accountApiUrl,cityServerUrl} from '../src/online-client.mjs';
import {copyFileIsolated,copyDirIsolated,areFilesIsolated} from './lib/isolated-copy.mjs';
import {resolveValidGitRoot} from './lib/git-root.mjs';
const {values}=parseArgs({options:{
 target:{type:'string',default:'local'},cities:{type:'string'},out:{type:'string'},
 'api-base-url':{type:'string'},'official-city-wss':{type:'string'},
}});
const {target}=values;
if(!['local','public','offline'].includes(target))throw Error('Unknown build target: '+target);
const root=process.cwd(),live=resolve(root,values.out??'dist'),previous=resolve(root,'build/dist.prev');
const onlineEnabled=target!=='offline',lanControlEnabled=target==='local';
const cityDirectories={changsha:'changsha',demo:'_template'};
const enabledCities=parseEnabledCities(values.cities??process.env.ENABLED_CITIES,Object.keys(cityDirectories));
const apiBase=values['api-base-url']??process.env.API_BASE_URL;
const officialWss=values['official-city-wss']??process.env.OFFICIAL_CITY_WSS;
const apiBaseUrl=onlineEnabled&&apiBase?accountApiUrl(apiBase):null;
const officialCityWss=onlineEnabled&&officialWss?cityServerUrl(officialWss):null;
if(target==='public'&&((apiBaseUrl&&!apiBaseUrl.startsWith('https:'))||
 (officialCityWss&&!officialCityWss.startsWith('wss:'))))throw Error('Public endpoints must use HTTPS and WSS');
const sharedCatalog=JSON.parse(await readFile(resolve(root,'shared-assets/catalog.json'),'utf8'));
const cityPacks=[];
for(const id of enabledCities){
 const directory=resolve(root,'cities',cityDirectories[id]);
 const pack=await loadCityPack(directory);
 const context=createCityContext({...pack,sharedCatalog});
 if(context.id!==id)throw Error('City manifest does not match '+id);
 cityPacks.push({directory,context});
}
const cityDescriptors=cityPacks.map(({context})=>({
 id:context.id,packVersion:context.manifest.packVersion,networkHash:context.networkHash,demo:context.manifest.demo,
 defaultSpawnPresetId:context.defaultSpawnPresetId,spawnPresets:context.spawnPresets,
 ...(target==='public'?{name:context.manifest.name}:{}),
}));
await mkdir(resolve(root,'build'),{recursive:true});
const out=await mkdtemp(resolve(root,'build/dist.tmp-'));
async function existingDirectory(path){
 const entry=await lstat(path).catch(error=>{if(error.code!=='ENOENT')throw error;});
 if(entry&&!entry.isDirectory())throw Error('Unexpected output path: '+path);
 return Boolean(entry);
}
async function runPool(items,concurrency,fn){
 let next=0;
 const limit=Math.max(1,Math.min(concurrency,items.length));
 async function worker(){
  while(next<items.length){
   const index=next++;
   await fn(items[index],index);
  }
 }
 await Promise.all(Array.from({length:limit},worker));
}
for(const family of ['city-kit','landmarks']){
 const base='assets/models/'+family,catalog=JSON.parse(await readFile(resolve(root,base,'catalog.json'),'utf8'));
 const baseDir=resolve(root,base);
 const items=[...catalog.models.map(model=>({path:model.url.replace('/'+base+'/',''),sha256:model.sha256})),...catalog.dependencies];
 await runPool(items,32,async item=>{
  const path=resolve(baseDir,item.path);
  if(!path.startsWith(baseDir+'/')&&!path.startsWith(baseDir+'\\'))throw new Error('Model dependency escapes asset directory');
  const hash=createHash('sha256').update(await readFile(path)).digest('hex');
  if(hash!==item.sha256)throw new Error(`Model source changed without catalog update: ${item.path}`);
 });
}
{
 const base='assets/models/nongeo-props',baseDir=resolve(root,base),catalogPath=resolve(baseDir,'catalog.json');
 let nonGeoText=null;
 try{nonGeoText=await readFile(catalogPath,'utf8');}catch(error){if(error.code!=='ENOENT')throw error;}
 if(nonGeoText!==null){
  const catalog=JSON.parse(nonGeoText);
  if(catalog.schemaVersion!==1||catalog.osmBound!==false||!Array.isArray(catalog.models)||!catalog.models.length)throw new Error('Invalid assets/models/nongeo-props/catalog.json structure');
  const maxBytes=5*1024*1024;
  const items=[];
  for(const model of catalog.models){
   if(model.osmBound!==false||model.pointLights!==0)throw new Error(`Invalid nongeo-props model policy: ${model.id}`);
   if('objectId' in model||'sourceKey' in model||/\bosm:(?:node|way|relation)\//i.test(JSON.stringify(model)))throw new Error(`Forbidden geographic claim in nongeo-props model: ${model.id}`);
   const rel=model.url.replace(/^(?:\.\/|\/)assets\/models\/nongeo-props\//,'');
   items.push({path:rel,sha256:model.sha256,maxBytes});
  }
  for(const dep of catalog.dependencies??[])items.push({path:dep.path,sha256:dep.sha256,maxBytes});
  await runPool(items,16,async item=>{
   const path=resolve(baseDir,item.path);
   if(!path.startsWith(baseDir+'/')&&!path.startsWith(baseDir+'\\'))throw new Error('Nongeo-props dependency escapes asset directory');
   const bytes=await readFile(path);
   if(bytes.byteLength>item.maxBytes)throw new Error(`Nongeo-props asset exceeds 5 MB: ${item.path}`);
   const hash=createHash('sha256').update(bytes).digest('hex');
   if(hash!==item.sha256)throw new Error(`Nongeo-props asset SHA256 mismatch: ${item.path}`);
  });
 }
}
const manifest=JSON.parse(await readFile(resolve(root,'data/world-manifest.json'),'utf8'));
const BUILD_CACHE_VERSION=1;
const BUILD_CACHE_PATH=resolve(root,'build/.build-cache.json');
const useBuildCache=!values.out&&process.env.BLOCK_CHANGSHA_NO_BUILD_CACHE!=='1';
const REUSABLE_ASSET_SUBDIRS=['assets/audio','assets/fonts','assets/textures','assets/ui'];
async function fingerprintTree(baseDir,relRoot){
 const absRoot=resolve(baseDir,relRoot);
 if(!(await existingDirectory(absRoot)))return null;
 const files=[];
 async function walk(rel){
  const entries=await readdir(resolve(baseDir,rel),{withFileTypes:true});
  for(const item of entries){
   const next=rel+'/'+item.name;
   if(item.isDirectory())await walk(next);
   else if(item.isFile())files.push(next);
  }
 }
 await walk(relRoot);
 files.sort();
 const stats=new Array(files.length);
 await runPool(files,64,async(rel,idx)=>{
  const st=await stat(resolve(baseDir,rel));
  stats[idx]=`${rel}:${st.size}:${st.mtimeMs}\n`;
 });
 const h=createHash('sha256').update(`v${BUILD_CACHE_VERSION}\n`);
 for(const line of stats)h.update(line);
 return {fp:h.digest('hex'),count:files.length,sampleRel:files[0]??null};
}
async function fingerprintFiles(baseDir,relPaths){
 const sorted=[...new Set(relPaths)].sort();
 const lines=new Array(sorted.length);
 await runPool(sorted,64,async(rel,idx)=>{
  try{
   const st=await stat(resolve(baseDir,rel));
   lines[idx]=`${rel}:${st.size}:${st.mtimeMs}\n`;
  }catch(error){
   if(error.code==='ENOENT')lines[idx]=`${rel}:ENOENT\n`;
   else throw error;
  }
 });
 const h=createHash('sha256').update(`v${BUILD_CACHE_VERSION}\n`);
 for(const line of lines)h.update(line);
 return h.digest('hex');
}
let buildCacheStore={version:BUILD_CACHE_VERSION,versions:{}};
let prevCacheEntry=null;
if(useBuildCache&&await existingDirectory(previous)){
 try{
  const parsed=JSON.parse(await readFile(BUILD_CACHE_PATH,'utf8'));
  if(parsed?.version===BUILD_CACHE_VERSION&&parsed.versions&&typeof parsed.versions==='object'){
   buildCacheStore=parsed;
   const prevInfo=JSON.parse(await readFile(resolve(previous,'build-info.json'),'utf8'));
   if(prevInfo?.cacheVersion&&parsed.versions[prevInfo.cacheVersion]){
    prevCacheEntry=parsed.versions[prevInfo.cacheVersion];
   }
  }
 }catch{
  // Cache miss or incomplete previous build: fall back to full isolated copy.
 }
}
const currentSubtrees={};
async function tryReuseSubtreeFromPrev(relSubDir,currentMeta){
 if(!prevCacheEntry||!currentMeta)return false;
 const cached=prevCacheEntry.subtrees?.[relSubDir];
 if(!cached||cached.fp!==currentMeta.fp||cached.count!==currentMeta.count)return false;
 const prevPath=resolve(previous,relSubDir);
 if(!(await existingDirectory(prevPath)))return false;
 if(currentMeta.sampleRel){
  try{
   const isolated=await areFilesIsolated(resolve(root,currentMeta.sampleRel),resolve(previous,currentMeta.sampleRel));
   if(!isolated)return false;
  }catch{
   return false;
  }
 }
 const destPath=resolve(out,relSubDir);
 await mkdir(resolve(destPath,'..'),{recursive:true});
 try{
  await rename(prevPath,destPath);
  return true;
 }catch{
  return false;
 }
}
const chunkEntries=Object.entries(manifest.chunks);
for(const [key,path] of chunkEntries){
  if(!/^-?\d+_-?\d+$/.test(key)||path!==`data/chunks/${key}.json`)throw new Error('Unsafe chunk path: '+path);
}
const activeChunkPaths=chunkEntries.map(([,p])=>p).sort();
const activeChunksFp=useBuildCache?await fingerprintFiles(root,activeChunkPaths):null;
const activeChunksMeta=activeChunksFp?{fp:activeChunksFp,count:activeChunkPaths.length,sampleRel:activeChunkPaths[0]??null}:null;
if(activeChunksMeta)currentSubtrees['data/chunks']=activeChunksMeta;

const boatAuditFp=useBuildCache
 ?await fingerprintFiles(root,[
  'data/world-manifest.json',
  'src/river-boat-routes.mjs',
  'scripts/lib/river-boat-route-audit.mjs',
 ])+':'+activeChunksFp
 :null;
if(boatAuditFp&&prevCacheEntry?.subtrees?.['boat-audit']?.fp===boatAuditFp&&typeof prevCacheEntry.subtrees['boat-audit'].log==='string'){
 console.log(prevCacheEntry.subtrees['boat-audit'].log);
 currentSubtrees['boat-audit']=prevCacheEntry.subtrees['boat-audit'];
}else{
 const {auditRiverBoatRoutes}=await import('./lib/river-boat-route-audit.mjs');
 const {RIVER_BOAT_ROUTE_PLAN}=await import('../src/river-boat-routes.mjs');
 const boatAudit=await auditRiverBoatRoutes({manifest,routePlan:RIVER_BOAT_ROUTE_PLAN,async readChunk(path,key){
  if(path!=='data/chunks/'+key+'.json')throw new Error('Unsafe chunk path: '+path);
  return JSON.parse(await readFile(resolve(root,path),'utf8'));
 }});
 if(!boatAudit.ok)throw new Error('Xiangjiang boat route audit failed: '+JSON.stringify(boatAudit.failures));
 const boatLog='Xiangjiang boat route audit passed for '+boatAudit.routes.map(r=>r.id).join(', ');
 console.log(boatLog);
 if(boatAuditFp)currentSubtrees['boat-audit']={fp:boatAuditFp,log:boatLog};
}
await mkdir(out,{recursive:true});
await mkdir(resolve(out,'assets'),{recursive:true});
const assetEntries=await readdir(resolve(root,'assets'),{withFileTypes:true});
const reusableAssetSet=new Set(REUSABLE_ASSET_SUBDIRS.map(s=>s.slice('assets/'.length)));
await Promise.all([
 ...['index.html','styles.css','manifest.webmanifest','sw.js','src'].map(item=>cp(resolve(root,item),resolve(out,item),{recursive:true})),
 ...assetEntries.map(async entry=>{
  const rel=`assets/${entry.name}`;
  if(entry.isDirectory()&&reusableAssetSet.has(entry.name)){
   const meta=useBuildCache?await fingerprintTree(root,rel):null;
   if(meta)currentSubtrees[rel]=meta;
   const reused=meta?await tryReuseSubtreeFromPrev(rel,meta):false;
   if(!reused){
    await copyDirIsolated(resolve(root,rel),resolve(out,rel),{freshDest:true});
   }
  }else if(entry.isDirectory()){
   await copyDirIsolated(resolve(root,rel),resolve(out,rel),{freshDest:true});
  }else if(entry.isFile()){
   await copyFileIsolated(resolve(root,rel),resolve(out,rel),{freshDest:true});
  }
 }),
 ...cityPacks.map(({directory,context})=>
  copyDirIsolated(directory,resolve(out,'cities',context.id),{filter:srcPath=>!srcPath.endsWith('README.md'),freshDest:true})
 ),
 copyDirIsolated(resolve(root,'shared-assets'),resolve(out,'shared-assets'),{freshDest:true}),
]);
await mkdir(resolve(out,'data'),{recursive:true});
const farSkylineFp=useBuildCache
 ?await fingerprintFiles(root,['data/world-manifest.json','data/building-height-evidence.json','scripts/build-far-skyline.mjs'])+':'+activeChunksFp
 :null;
let reusedFarSkyline=false;
if(farSkylineFp&&prevCacheEntry?.subtrees?.['data/far-skyline']?.fp===farSkylineFp){
 try{
  await rename(resolve(previous,'data/far-skyline.json'),resolve(out,'data/far-skyline.json'));
  if(typeof prevCacheEntry.subtrees['data/far-skyline'].log==='string')console.log(prevCacheEntry.subtrees['data/far-skyline'].log);
  currentSubtrees['data/far-skyline']=prevCacheEntry.subtrees['data/far-skyline'];
  reusedFarSkyline=true;
 }catch{
  reusedFarSkyline=false;
 }
}
let skylineAssetKeys=null;
if(!reusedFarSkyline){
 const skyRes=await (await import('./build-far-skyline.mjs')).buildFarSkyline(root,resolve(out,'data/far-skyline.json'),{collectChunkAssetKeys:true});
 skylineAssetKeys=skyRes;
 if(farSkylineFp){
  const skyLog=skyRes&&typeof skyRes.boxes==='number'?`Far skyline: ${skyRes.boxes} boxes, 1 draw call, ${skyRes.triangles} triangles, ${skyRes.bytes} bytes / ${skyRes.gzipBytes} gzip bytes`:null;
  currentSubtrees['data/far-skyline']={fp:farSkylineFp,log:skyLog};
 }
}
await runPool(['pois.json','pois.csv','sources.json','world-manifest.json','graph.json','map.json','data-report.json','building-assets.json','building-height-evidence.json','building-exteriors.json','urban-boundary.geojson','district-boundaries.geojson','urban-scope-source.json','road-profiles.json','road-dimensions.json','water-bodies.json','public-areas.json','street-life.json'],32,item=>
 copyFileIsolated(resolve(root,'data',item),resolve(out,'data',item))
);
const narrativesSource=resolve(root,'data/poi-narratives.json'),narrativesOut=resolve(out,'data/poi-narratives.json');
await mkdir(resolve(out,'data/authoring'),{recursive:true});
await copyFileIsolated(resolve(root,'data/authoring/orange-tip.json'),resolve(out,'data/authoring/orange-tip.json'));
await mkdir(resolve(out,'data/transit'),{recursive:true});
await runPool(['metro-changsha.json','bus-changsha.json','rail-changsha.json','air-maglev-changsha.json'],32,item=>
 copyFileIsolated(resolve(root,'data/transit',item),resolve(out,'data/transit',item))
);
let narrativesText=null;
try{narrativesText=await readFile(narrativesSource,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}
if(narrativesText!==null){
 let narratives;try{narratives=JSON.parse(narrativesText);}catch(e){throw new Error(`Invalid data/poi-narratives.json: ${e.message}`);}
 if(!(narratives?.schemaVersion===1&&narratives?.contentScope==='expressive-narrative-only'&&narratives?.byId&&typeof narratives.byId==='object'&&!Array.isArray(narratives.byId)))throw new Error('Invalid data/poi-narratives.json structure');
 await copyFileIsolated(narrativesSource,narrativesOut);
}else await rm(narrativesOut,{force:true});
const {validateNpcDialoguesDocument,validateAudioGuidesDocument,selectAudioGuideTargets}=await import('./lib/pack2-validator.mjs');
async function readOptionalPack2(name){
 try{return await readFile(resolve(root,'data',name),'utf8');}catch(e){if(e.code==='ENOENT')return null;throw e;}
}
function parseOptionalPack2(name,text){
 let value;try{value=JSON.parse(text);}catch(e){throw new Error(`Invalid data/${name}: ${e.message}`);}
 if(!value||typeof value!=='object'||Array.isArray(value)||value.schemaVersion!==1)throw new Error(`Invalid data/${name} structure`);
 return value;
}
const npcText=await readOptionalPack2('npc-dialogues.json'),npcOut=resolve(out,'data/npc-dialogues.json');
if(npcText!==null){
 const dialogues=parseOptionalPack2('npc-dialogues.json',npcText),validation=validateNpcDialoguesDocument(dialogues);
 if(!(dialogues.contentScope==='expressive-dialogue-only'&&dialogues.byBucket&&typeof dialogues.byBucket==='object'&&!Array.isArray(dialogues.byBucket)&&validation.ok))throw new Error(`Invalid data/npc-dialogues.json structure: ${validation.errors.slice(0,3).map(e=>e.field+' '+e.message).join('; ')}`);
 await copyFileIsolated(resolve(root,'data/npc-dialogues.json'),npcOut);
}else await rm(npcOut,{force:true});
const audioText=await readOptionalPack2('audio-guides.json'),audioOut=resolve(out,'data/audio-guides.json');
if(audioText!==null){
 const guides=parseOptionalPack2('audio-guides.json',audioText);
 if(!(guides.contentScope==='expressive-audio-guide-only'&&guides.byId&&typeof guides.byId==='object'&&!Array.isArray(guides.byId)))throw new Error('Invalid data/audio-guides.json structure');
 const poiDocument=JSON.parse(await readFile(resolve(root,'data/pois.json'),'utf8')),poiRecords=Array.isArray(poiDocument)?poiDocument:poiDocument.records;
 const validation=validateAudioGuidesDocument(guides,selectAudioGuideTargets(poiRecords,{limit:poiRecords.length+2}));
 if(!validation.ok)throw new Error(`Invalid data/audio-guides.json structure: ${validation.errors.slice(0,3).map(e=>e.field+' '+e.message).join('; ')}`);
 const audioChecks=Object.entries(guides.byId).filter(([,entry])=>entry.audioPath);
 await runPool(audioChecks,32,async([id,entry])=>{
  const file=resolve(root,entry.audioPath),assets=resolve(root,'assets');
  if(!file.startsWith(assets+'/')&&!file.startsWith(assets+'\\'))throw new Error(`Invalid audio path for ${id}: ${entry.audioPath}`);
  let info;try{info=await stat(file);}catch(e){if(e.code==='ENOENT')throw new Error(`Declared audio file is missing for ${id}: ${entry.audioPath}`);throw e;}
  if(!info.isFile())throw new Error(`Declared audio path is not a file for ${id}: ${entry.audioPath}`);
 });
 await copyFileIsolated(resolve(root,'data/audio-guides.json'),audioOut);
}else await rm(audioOut,{force:true});
const audioV2Text=await readOptionalPack2('audio-guides-v2.json'),audioV2Out=resolve(out,'data/audio-guides-v2.json');
if(audioV2Text!==null){
 let guidesV2;try{guidesV2=JSON.parse(audioV2Text);}catch(e){throw new Error(`Invalid data/audio-guides-v2.json: ${e.message}`);}
 const {validAudioGuidesV2}=await import('../src/audio-guide-v2.mjs');
 if(!validAudioGuidesV2(guidesV2))throw new Error('Invalid data/audio-guides-v2.json structure');
 const guidesV2Dir=resolve(root,'assets/audio/guides-v2');
 const checkV2Audio=async(label,audioPath)=>{
  if(typeof audioPath!=='string'||!/^assets\/audio\/guides-v2\/(?:primary|night|deep|stop)\/[^/\\]+\.ogg$/.test(audioPath))throw new Error(`Invalid v2 audio path for ${label}: ${audioPath}`);
  const file=resolve(root,audioPath);
  if(!file.startsWith(guidesV2Dir+'/')&&!file.startsWith(guidesV2Dir+'\\'))throw new Error(`Invalid v2 audio path for ${label}: ${audioPath}`);
  let info;try{info=await stat(file);}catch(e){if(e.code==='ENOENT')throw new Error(`Declared v2 audio file is missing for ${label}: ${audioPath}`);throw e;}
  if(!info.isFile())throw new Error(`Declared v2 audio path is not a file for ${label}: ${audioPath}`);
 };
 const v2Checks=[];
 for(const [id,record]of Object.entries(guidesV2.byId)){
  for(const [chapter,entry]of Object.entries(record.chapters))v2Checks.push([`${id}:${chapter}`,entry.audioPath]);
 }
 for(const [id,stop]of Object.entries(guidesV2.stopsById))v2Checks.push([`stop:${id}`,stop.audioPath]);
 await runPool(v2Checks,32,([label,audioPath])=>checkV2Audio(label,audioPath));
 await copyFileIsolated(resolve(root,'data/audio-guides-v2.json'),audioV2Out);
}else await rm(audioV2Out,{force:true});
const audioEnText=await readOptionalPack2('audio-guides-en.json'),audioEnOut=resolve(out,'data/audio-guides-en.json');
if(audioEnText!==null){
 let guidesEn;try{guidesEn=JSON.parse(audioEnText);}catch(e){throw new Error(`Invalid data/audio-guides-en.json: ${e.message}`);}
 const {validAudioGuidesEn}=await import('../src/audio-guide-v2.mjs');
 if(!validAudioGuidesEn(guidesEn))throw new Error('Invalid data/audio-guides-en.json structure');
 const guidesEnDir=resolve(root,'assets/audio/guides-en');
 const checkEnAudio=async(label,audioPath,isStop=false)=>{
  const pattern=isStop?/^assets\/audio\/guides-en\/stop-[^/\\]+\.ogg$/:/^assets\/audio\/guides-en\/(?!stop-)[^/\\]+\.ogg$/;
  if(typeof audioPath!=='string'||!pattern.test(audioPath))throw new Error(`Invalid en audio path for ${label}: ${audioPath}`);
  const file=resolve(root,audioPath);
  if(!file.startsWith(guidesEnDir+'/')&&!file.startsWith(guidesEnDir+'\\'))throw new Error(`Invalid en audio path for ${label}: ${audioPath}`);
  let info;try{info=await stat(file);}catch(e){if(e.code==='ENOENT')throw new Error(`Declared en audio file is missing for ${label}: ${audioPath}`);throw e;}
  if(!info.isFile())throw new Error(`Declared en audio path is not a file for ${label}: ${audioPath}`);
 };
 const enChecks=[];
 for(const [id,record]of Object.entries(guidesEn.byId)){
  for(const [chapter,entry]of Object.entries(record.chapters))enChecks.push([`${id}:${chapter}`,entry.audioPath,false]);
 }
 for(const [id,stop]of Object.entries(guidesEn.stopsById))enChecks.push([`stop:${id}`,stop.audioPath,true]);
 await runPool(enChecks,32,([label,audioPath,isStop])=>checkEnAudio(label,audioPath,isStop));
 await copyFileIsolated(resolve(root,'data/audio-guides-en.json'),audioEnOut);
}else await rm(audioEnOut,{force:true});
const textureText=await readOptionalPack2('texture-manifest.json'),textureOut=resolve(out,'data/texture-manifest.json');
if(textureText!==null){
 const textures=parseOptionalPack2('texture-manifest.json',textureText);
 if(!(textures.atlas&&Array.isArray(textures.facades)&&Array.isArray(textures.surfaces)))throw new Error('Invalid data/texture-manifest.json structure');
 const emissiveAtlasPath=textures.atlas.emissiveAtlas??textures.emissiveAtlas;
 const paths=new Set([textures.atlas.path,textures.atlas.rolesMaskPath,...(emissiveAtlasPath!=null?[emissiveAtlasPath]:[]),...textures.facades.map(item=>item?.path),...textures.surfaces.map(item=>item?.path)]);
 await runPool([...paths],32,async path=>{
  if(typeof path!=='string'||!path)throw new Error('Invalid texture-manifest asset path');
  const file=resolve(root,path),assets=resolve(root,'assets');
  if(!file.startsWith(assets+'/')&&!file.startsWith(assets+'\\'))throw new Error(`Texture path escapes assets: ${path}`);
  let info;try{info=await stat(file);}catch(e){if(e.code==='ENOENT')throw new Error(`Declared texture file is missing: ${path}`);throw e;}
  if(!info.isFile())throw new Error(`Declared texture path is not a file: ${path}`);
 });
 await copyFileIsolated(resolve(root,'data/texture-manifest.json'),textureOut);
}else await rm(textureOut,{force:true});
const visualsText=await readOptionalPack2('poi-visuals.json'),visualsOut=resolve(out,'data/poi-visuals.json');
if(visualsText!==null){
 const visuals=parseOptionalPack2('poi-visuals.json',visualsText);
 if(!(visuals.contentScope==='expressive-visual-only'&&visuals.aliases&&typeof visuals.aliases==='object'&&!Array.isArray(visuals.aliases)&&Array.isArray(visuals.postcards)&&Array.isArray(visuals.stamps)))throw new Error('Invalid data/poi-visuals.json structure');
 const visualChecks=[];
 for(const [kind,records]of [['postcards',visuals.postcards],['stamps',visuals.stamps]])for(const record of records){
  if(!record||typeof record.id!=='string'||!record.id||typeof record.name!=='string'||!record.name||typeof record.path!=='string'||!/^assets\/ui\/(postcards|stamps)\/[^/]+\.webp$/.test(record.path)||!record.path.startsWith(`assets/ui/${kind}/`))throw new Error(`Invalid ${kind} visual record`);
  visualChecks.push(record);
 }
 if(visuals.silhouettes!==undefined){
  if(!Array.isArray(visuals.silhouettes))throw new Error('Invalid data/poi-visuals.json silhouettes structure');
  for(const record of visuals.silhouettes){
   if(!record||typeof record.id!=='string'||!record.id||typeof record.name!=='string'||!record.name||typeof record.path!=='string'||!/^assets\/ui\/silhouettes\/[^/]+\.webp$/.test(record.path)||record.width!==128||record.height!==128)throw new Error('Invalid silhouettes visual record');
   visualChecks.push(record);
  }
 }
 await runPool(visualChecks,32,async record=>{
  const file=resolve(root,record.path),assets=resolve(root,'assets/ui');
  if(!file.startsWith(assets+'/')&&!file.startsWith(assets+'\\'))throw new Error(`Visual path escapes assets/ui: ${record.path}`);
  let info;try{info=await stat(file);}catch(e){if(e.code==='ENOENT')throw new Error(`Declared visual file is missing for ${record.id}: ${record.path}`);throw e;}
  if(!info.isFile())throw new Error(`Declared visual path is not a file for ${record.id}: ${record.path}`);
 });
 await copyFileIsolated(resolve(root,'data/poi-visuals.json'),visualsOut);
}else await rm(visualsOut,{force:true});
const {validPack6Art,validNpcDialoguesV2,validWalkStories,validPoiChronicles}=await import('../src/city-stories.mjs');
async function assertAssetFile(relPath,baseDir,label){
 const base=resolve(root,baseDir),file=resolve(root,relPath);
 if(!file.startsWith(base+'/')&&!file.startsWith(base+'\\'))throw new Error(`Asset path escapes ${baseDir} for ${label}: ${relPath}`);
 let info;try{info=await stat(file);}catch(e){if(e.code==='ENOENT')throw new Error(`Declared asset file is missing for ${label}: ${relPath}`);throw e;}
 if(!info.isFile())throw new Error(`Declared asset path is not a file for ${label}: ${relPath}`);
}
const pack6ArtText=await readOptionalPack2('pack6-art.json'),pack6ArtOut=resolve(out,'data/pack6-art.json');
if(pack6ArtText!==null){
 let pack6Art;try{pack6Art=JSON.parse(pack6ArtText);}catch(e){throw new Error(`Invalid data/pack6-art.json: ${e.message}`);}
 if(!validPack6Art(pack6Art))throw new Error('Invalid data/pack6-art.json structure');
 const pack6Checks=[[pack6Art.welcomeCover.path,'assets/ui','welcomeCover']];
 for(const banner of pack6Art.banners)pack6Checks.push([banner.path,'assets/ui/banners',`banner:${banner.routeId}`]);
 for(const [role,list]of Object.entries(pack6Art.portraitsByRole))for(const item of list)pack6Checks.push([item.path,'assets/ui/portraits',`portrait:${role}:${item.id}`]);
 await runPool(pack6Checks,32,([relPath,baseDir,label])=>assertAssetFile(relPath,baseDir,label));
 await copyFileIsolated(resolve(root,'data/pack6-art.json'),pack6ArtOut);
}else await rm(pack6ArtOut,{force:true});
const npcV2Text=await readOptionalPack2('npc-dialogues-v2.json'),npcV2Out=resolve(out,'data/npc-dialogues-v2.json');
if(npcV2Text!==null){
 let npcV2;try{npcV2=JSON.parse(npcV2Text);}catch(e){throw new Error(`Invalid data/npc-dialogues-v2.json: ${e.message}`);}
 if(!validNpcDialoguesV2(npcV2))throw new Error('Invalid data/npc-dialogues-v2.json structure');
 const npcV2Checks=[];
 for(const [bucketKey,bucket]of Object.entries(npcV2.byBucket)){
  for(const entry of bucket.entries){
   for(const turn of ['greeting','followUp','storyTurn','photoLine']){
    const clipPath=entry.audio?.[turn]?.audioPath??(turn==='greeting'?entry.audioPath:entry[`${turn}AudioPath`]);
    if(clipPath)npcV2Checks.push([clipPath,'assets/audio/npc',`${bucketKey}:${entry.id}:${turn}`]);
   }
  }
 }
 await runPool(npcV2Checks,32,([relPath,baseDir,label])=>assertAssetFile(relPath,baseDir,label));
 await copyFileIsolated(resolve(root,'data/npc-dialogues-v2.json'),npcV2Out);
}else await rm(npcV2Out,{force:true});
const walkStoriesText=await readOptionalPack2('walk-stories.json'),walkStoriesOut=resolve(out,'data/walk-stories.json');
if(walkStoriesText!==null){
 let stories;try{stories=JSON.parse(walkStoriesText);}catch(e){throw new Error(`Invalid data/walk-stories.json: ${e.message}`);}
 if(!validWalkStories(stories))throw new Error('Invalid data/walk-stories.json structure');
 const walkChecks=[];
 for(const route of stories.routes){
  for(const ep of route.episodes){
   for(const clip of ep.clips)walkChecks.push([clip.audioPath,'assets/audio/radio',`${ep.key}:${clip.turnIndex}`]);
  }
 }
 await runPool(walkChecks,32,([relPath,baseDir,label])=>assertAssetFile(relPath,baseDir,label));
 await copyFileIsolated(resolve(root,'data/walk-stories.json'),walkStoriesOut);
}else await rm(walkStoriesOut,{force:true});
const walkStoriesEnText=await readOptionalPack2('walk-stories-en.json'),walkStoriesEnOut=resolve(out,'data/walk-stories-en.json');
if(walkStoriesEnText!==null){
 let storiesEn;try{storiesEn=JSON.parse(walkStoriesEnText);}catch(e){throw new Error(`Invalid data/walk-stories-en.json: ${e.message}`);}
 const {validWalkStoriesEn}=await import('../src/city-stories.mjs');
 if(!validWalkStoriesEn(storiesEn))throw new Error('Invalid data/walk-stories-en.json structure');
 const walkEnChecks=[];
 for(const route of storiesEn.routes){
  for(const ep of route.episodes){
   for(const [ci,clip]of ep.clips.entries())walkEnChecks.push([clip.audioPath,'assets/audio/radio-en',`${ep.key}:${ci+1}`]);
  }
 }
 await runPool(walkEnChecks,32,([relPath,baseDir,label])=>assertAssetFile(relPath,baseDir,label));
 await copyFileIsolated(resolve(root,'data/walk-stories-en.json'),walkStoriesEnOut);
}else await rm(walkStoriesEnOut,{force:true});
const narrativesEnText=await readOptionalPack2('poi-narratives-en.json'),narrativesEnOut=resolve(out,'data/poi-narratives-en.json');
if(narrativesEnText!==null){
 let narrEn;try{narrEn=JSON.parse(narrativesEnText);}catch(e){throw new Error(`Invalid data/poi-narratives-en.json: ${e.message}`);}
 const {validPoiNarrativesEn}=await import('../src/city-stories.mjs');
 if(!validPoiNarrativesEn(narrEn))throw new Error('Invalid data/poi-narratives-en.json structure');
 await copyFileIsolated(resolve(root,'data/poi-narratives-en.json'),narrativesEnOut);
}else await rm(narrativesEnOut,{force:true});
const chroniclesText=await readOptionalPack2('poi-chronicles.json'),chroniclesOut=resolve(out,'data/poi-chronicles.json');
if(chroniclesText!==null){
 let chronicles;try{chronicles=JSON.parse(chroniclesText);}catch(e){throw new Error(`Invalid data/poi-chronicles.json: ${e.message}`);}
 if(!validPoiChronicles(chronicles))throw new Error('Invalid data/poi-chronicles.json structure');
 await copyFileIsolated(resolve(root,'data/poi-chronicles.json'),chroniclesOut);
}else await rm(chroniclesOut,{force:true});
const evidenceData = JSON.parse(await readFile(resolve(out, 'data/building-height-evidence.json'), 'utf8'));
let sourceSha256=null;
try {
  const bytes=await readFile(resolve(root,'data/raw/changsha-world.osm.json'));
  sourceSha256=createHash('sha256').update(bytes).digest('hex');
} catch(error) {
  if(error.code!=='ENOENT')throw error;
  console.warn('Missing data/raw/changsha-world.osm.json: building with unverified OSM height evidence.');
  evidenceData.sourceVerified=false;
}
if(sourceSha256!==null&&sourceSha256!==evidenceData.sourceSha256)throw new Error('Building height evidence OSM SHA mismatch');
evidenceData._validated = true;
await writeFile(resolve(out, 'data/building-height-evidence.json'), JSON.stringify(evidenceData));
const derivedChunksFp=useBuildCache
 ?await fingerprintFiles(root,[
  'data/world-manifest.json',
  'data/building-height-evidence.json',
  'data/building-exteriors.json',
  'data/raw/changsha-world.osm.json',
  'src/building-dimensions.mjs',
  'src/building-exteriors.mjs',
 ])+':'+activeChunksFp
 :null;
if(derivedChunksFp){
 currentSubtrees['data/building-derived']={fp:derivedChunksFp,count:activeChunkPaths.length,sampleRel:null};
}
let reusedDerivedBuildingChunks=false;
if(
 derivedChunksFp&&
 prevCacheEntry?.subtrees?.['data/building-derived']?.fp===derivedChunksFp&&
 await existingDirectory(resolve(previous,'data/building-height-evidence-chunks'))&&
 await existingDirectory(resolve(previous,'data/building-exteriors-chunks'))
){
 try{
  const derivedFiles=[
   'data/building-height-evidence.runtime.json',
   'data/building-height-evidence-index.json',
   'data/building-exteriors.runtime.json',
   'data/building-exteriors-index.json',
  ];
  for(const rel of derivedFiles){
   await stat(resolve(previous,rel));
  }
  await rename(resolve(previous,'data/building-height-evidence-chunks'),resolve(out,'data/building-height-evidence-chunks'));
  await rename(resolve(previous,'data/building-exteriors-chunks'),resolve(out,'data/building-exteriors-chunks'));
  for(const rel of derivedFiles){
   await rename(resolve(previous,rel),resolve(out,rel));
  }
  reusedDerivedBuildingChunks=true;
 }catch{
  reusedDerivedBuildingChunks=false;
 }
}
if(!reusedDerivedBuildingChunks){
 let chunkAssetKeys=skylineAssetKeys?.chunkAssetKeys??null;
 let chunkAssetKeysByChunk=skylineAssetKeys?.chunkAssetKeysByChunk??null;
 if(!chunkAssetKeys||!chunkAssetKeysByChunk){
  chunkAssetKeys=new Set();
  chunkAssetKeysByChunk=new Map();
  await runPool(chunkEntries,32,async([key,path])=>{
   const text=await readFile(resolve(root,path),'utf8');
   const re=/"key"\s*:\s*"((?:way|relation)\/\d+)"/g;
   const perChunk=new Set();
   for(let m;(m=re.exec(text))!==null;){chunkAssetKeys.add(m[1]);perChunk.add(m[1]);}
   chunkAssetKeysByChunk.set(key,perChunk);
  });
 }
 const runtimeEntries={};
 for(const [key,entry] of Object.entries(evidenceData.entries)){
  if(chunkAssetKeys.size>0&&!chunkAssetKeys.has(key))continue;
  runtimeEntries[key]=entry.footprintIoU===1
   ?[entry.heightMeters,entry.varianceMeters2]
   :[entry.heightMeters,entry.varianceMeters2,entry.footprintIoU];
 }
 await writeFile(resolve(out,'data/building-height-evidence.runtime.json'),JSON.stringify({
  schemaVersion:evidenceData.schemaVersion,
  units:evidenceData.units,
  method:evidenceData.method,
  sourceSha256:evidenceData.sourceSha256,
  provider:evidenceData.provider,
  _validated:true,
  _runtimeCompact:1,
  entries:runtimeEntries,
 }));
 const {partitionBuildingHeightEvidenceByChunk}=await import('../src/building-dimensions.mjs');
 const {index:heightEvidenceIndex,chunks:heightEvidenceChunks}=partitionBuildingHeightEvidenceByChunk(evidenceData,chunkAssetKeysByChunk);
 await writeFile(resolve(out,'data/building-height-evidence-index.json'),JSON.stringify(heightEvidenceIndex));
 const heightEvidenceChunksOut=resolve(out,'data/building-height-evidence-chunks');
 await mkdir(heightEvidenceChunksOut,{recursive:true});
 await runPool(Object.entries(heightEvidenceChunks),32,([key,chunkData])=>
  writeFile(resolve(heightEvidenceChunksOut,`${key}.json`),JSON.stringify(chunkData))
 );
 const exteriorCatalogData=JSON.parse(await readFile(resolve(root,'data/building-exteriors.json'),'utf8'));
 const {slimBuildingExteriorsCatalog,partitionBuildingExteriorsByChunk}=await import('../src/building-exteriors.mjs');
 await writeFile(resolve(out,'data/building-exteriors.runtime.json'),JSON.stringify(slimBuildingExteriorsCatalog(exteriorCatalogData)));
 const {index:exteriorIndex,chunks:exteriorChunks}=partitionBuildingExteriorsByChunk(exteriorCatalogData,chunkAssetKeysByChunk);
 await writeFile(resolve(out,'data/building-exteriors-index.json'),JSON.stringify(exteriorIndex));
 const exteriorChunksOut=resolve(out,'data/building-exteriors-chunks');
 await mkdir(exteriorChunksOut,{recursive:true});
 await runPool(Object.entries(exteriorChunks),32,([key,chunkData])=>
  writeFile(resolve(exteriorChunksOut,`${key}.json`),JSON.stringify(chunkData))
 );
}
const {packRuntimePois}=await import('../src/pois-slim.mjs');
const rawPoisData=JSON.parse(await readFile(resolve(root,'data/pois.json'),'utf8'));
await writeFile(resolve(out,'data/pois.runtime.json'),JSON.stringify(packRuntimePois(rawPoisData)));
const publicAreas=JSON.parse(await readFile(resolve(root,'data/public-areas.json'),'utf8'));
const {validatePublicAreas}=await import('../src/public-areas.mjs');
validatePublicAreas(publicAreas,manifest,JSON.parse(await readFile(resolve(root,'data/building-assets.json'),'utf8')).sourceSha256);
if(manifest.terrain?.grading){
 const grading=JSON.parse(await readFile(resolve(root,'data/terrain-grading.json'),'utf8'));
 if(JSON.stringify(grading)!==JSON.stringify(manifest.terrain.grading))throw new Error('Terrain grading changed: regenerate the world before building.');
}
if(manifest.environmentObjects){
  const binding=manifest.environmentObjects;if(binding.catalogFile!=='data/environment-objects.json')throw new Error('Unsupported environment catalog path');
  const bytes=await readFile(resolve(root,binding.catalogFile));if(createHash('sha256').update(bytes).digest('hex')!==binding.catalogSha256)throw new Error('Environment catalog changed without source/manifest binding');
  await copyFileIsolated(resolve(root,binding.catalogFile),resolve(out,binding.catalogFile));
}
if(createHash('sha256').update(await readFile(resolve(root,'data/road-profiles.json'))).digest('hex')!==manifest.roadSections?.profilesSha256)throw new Error('Road profiles changed: regenerate urban data before building.');
if(manifest.roadSections?.elevationsFile){
  const binding=manifest.roadSections;if(binding.elevationsFile!=='data/bridge-elevations.json')throw new Error('Unsupported bridge elevation evidence path');
  const bytes=await readFile(resolve(root,binding.elevationsFile));if(createHash('sha256').update(bytes).digest('hex')!==binding.elevationsSha256)throw new Error('Bridge elevation evidence changed without manifest binding');
  await copyFileIsolated(resolve(root,binding.elevationsFile),resolve(out,binding.elevationsFile));
}
if(createHash('sha256').update(await readFile(resolve(root,'data/water-bodies.json'))).digest('hex')!==manifest.waterBodies?.catalogSha256)throw new Error('Water definitions changed: regenerate urban data before building.');
const chunksOut=resolve(out,'data/chunks');
const reusedChunksDir=activeChunksMeta?await tryReuseSubtreeFromPrev('data/chunks',activeChunksMeta):false;
if(!reusedChunksDir){
 await mkdir(chunksOut,{recursive:true});
 await runPool(chunkEntries,32,([,path])=>copyFileIsolated(resolve(root,path),resolve(out,path),{freshDest:true}));
}
// Remove only obsolete, strictly named generated JSON files in this exact build directory.
const obsoleteChunks=(await readdir(chunksOut)).filter(name=>/^-?\d+_-?\d+\.json$/.test(name)&&!manifest.chunks[name.slice(0,-5)]);
await runPool(obsoleteChunks,32,name=>rm(resolve(chunksOut,name)));
await mkdir(resolve(out,'vendor/three'),{recursive:true});
await copyFileIsolated(resolve(root,'node_modules/three/LICENSE'),resolve(out,'vendor/three/LICENSE'));
if(target!=='public'){
 await runPool(['three.module.js','three.core.js'],32,name=>copyFileIsolated(resolve(root,'node_modules/three/build',name),resolve(out,'vendor/three',name)));
 await runPool(['loaders/GLTFLoader.js','utils/BufferGeometryUtils.js','utils/SkeletonUtils.js'],32,async path=>{
  await mkdir(resolve(out,'vendor/three/addons',path,'..'),{recursive:true});
  await copyFileIsolated(resolve(root,'node_modules/three/examples/jsm',path),resolve(out,'vendor/three/addons',path));
 });
}
// These browser URLs live in source files outside the release write scope.
// Rewrite only their deployed copies, after validating the source catalogs.
for(const name of ['app-map','app-guide','city-audio','game-hud','pixel-surfaces','model-assets','source-model-sites']){
 const file=resolve(out,`src/${name}.mjs`);
 const source=await readFile(file,'utf8');
 await writeFile(file,source.replace(/(["'`])\/(?=(?:data|assets)\/)/g,'$1./')
  .replace(/(\b(?:src|href)=["'])\/(?=\$\{)/g,'$1./')
  .replaceAll("'/'+","'./'+")
  .replace("path.startsWith('/')?path:`/${path.replace(/^\\.\\//,'')}`",
    "`./${path.replace(/^(?:\\.\\/|\\/)/,'')}`")
  .replace("return './'+urlOrPath;","return urlOrPath;"));
}
for(const family of ['city-kit','landmarks']){
 const file=resolve(out,`assets/models/${family}/catalog.json`);
 const catalog=await readFile(file,'utf8');
 await writeFile(file,catalog.replace(/"\/(?=assets\/)/g,'"./'));
}
const gitRoot=resolveValidGitRoot(root);
const git=(...args)=>execFileSync('git',args,{cwd:gitRoot,encoding:'utf8'}).trim();
const bundles=target==='public'?await (await import('./lib/public-esm.mjs')).bundlePublic(out):null;
async function shortAssetHash(relPath){
 return createHash('sha256').update(await readFile(resolve(out,relPath))).digest('hex').slice(0,10);
}
const versionedAssets={
 './styles.css':await shortAssetHash('styles.css'),
 './assets/ui/home/landscape.webp':await shortAssetHash('assets/ui/home/landscape.webp'),
 './assets/ui/home/portrait.webp':await shortAssetHash('assets/ui/home/portrait.webp'),
};
const indexFile=resolve(out,'index.html');
{
 let html=await readFile(indexFile,'utf8');
 if(bundles){
  const homeShellBundle=bundles.manifest.entries['src/home-shell.mjs']??null;
  const appBundle=bundles.manifest.entries['src/app.mjs']
   ??(homeShellBundle
    ?bundles.manifest.files[homeShellBundle]?.imports?.find(edge=>edge.kind==='dynamic-import'&&/\/(?:chunk-)?app-[A-Z0-9]+\.js$/.test(edge.path))?.path
     ??bundles.manifest.files[homeShellBundle]?.imports?.find(edge=>edge.kind==='dynamic-import')?.path
    :null);
  if(/data-app-entry=(['"])\.\/src\/app\.mjs\1/.test(html)){
   if(!appBundle)throw new Error('Missing bundled app entry for data-app-entry rewrite');
   html=html.replace(/data-app-entry=(['"])\.\/src\/app\.mjs\1/g,`data-app-entry=$1./${appBundle}$1`);
  }
 }
 for(const [assetPath,assetHash] of Object.entries(versionedAssets)){
  const escaped=assetPath.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  html=html.replace(new RegExp(`(['"])${escaped}(?!\\?v=)\\1`,'g'),`$1${assetPath}?v=${assetHash}$1`);
 }
 await writeFile(indexFile,html);
}
const {version:releaseVersion}=JSON.parse(await readFile(resolve(root,'package.json'),'utf8'));
const hasOutFile=async relPath=>{try{return (await stat(resolve(out,relPath))).isFile();}catch{return false;}};
const dataArtifacts={
 heightEvidenceIndex:await hasOutFile('data/building-height-evidence-index.json'),
 heightEvidenceRuntime:await hasOutFile('data/building-height-evidence.runtime.json'),
 poisRuntime:await hasOutFile('data/pois.runtime.json'),
 buildingExteriorsIndex:await hasOutFile('data/building-exteriors-index.json'),
 buildingExteriorsRuntime:await hasOutFile('data/building-exteriors.runtime.json'),
};
const buildIdentity={version:releaseVersion,commit:git('rev-parse','HEAD'),
 dirty:Boolean(git('status','--porcelain')),target,onlineEnabled,lanControlEnabled,
 enabledCities,apiBaseUrl,officialCityWss,cityDescriptors,rawSourceVerified:sourceSha256!==null,
 dataArtifacts,
 ...(bundles?{bundled:true,bundleFingerprint:bundles.fingerprint}:{})};
const buildInfo={...buildIdentity,builtAt:new Date().toISOString(),schemaVersion:1,sourceSha256,
 chunks:Object.keys(manifest.chunks).length};
// Include only deployed content; timestamps and previous worker output are excluded.
async function workerFingerprint(base,template,identity,cacheOpts=null){
 const hash=createHash('sha256').update(template).update(JSON.stringify(identity));
 const modules=[];
 const files=[];
 async function scan(folder){
  const entries=await readdir(resolve(base,folder),{withFileTypes:true});
  for(const item of entries.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)){
   const path=folder?folder+'/'+item.name:item.name;
   if(item.isDirectory()){await scan(path);continue;}
   if(!item.isFile()||path==='build-info.json'||path==='sw.js')continue;
   files.push(path);
  }
 }
 await scan('');
 const digests=new Array(files.length);
 const statFn=cacheOpts?.stat??null;
 const prevDigests=cacheOpts?.prevDigests??null;
 const nextDigests=statFn?{}:null;
 let next=0;
 const workers=Math.min(16,files.length);
 await Promise.all(Array.from({length:workers},async()=>{
  while(next<files.length){
   const index=next++;
   const rel=files[index];
   const full=resolve(base,rel);
   if(statFn){
    const st=await statFn(full);
    const cached=prevDigests?.[rel];
    if(cached&&cached[0]===st.size&&cached[1]===st.mtimeMs&&typeof cached[2]==='string'){
     digests[index]=cacheOpts.fromHex(cached[2]);
     nextDigests[rel]=cached;
     continue;
    }
    const buf=createHash('sha256').update(await readFile(full)).digest();
    digests[index]=buf;
    nextDigests[rel]=[st.size,st.mtimeMs,buf.toString('hex')];
   }else{
    digests[index]=createHash('sha256').update(await readFile(full)).digest();
   }
  }
 }));
 for(let i=0;i<files.length;i++){
  const path=files[i];
  if(/^(src|vendor)\/.*\.m?js$/.test(path))modules.push('./'+path);
  hash.update(JSON.stringify(path)).update(digests[i]);
 }
 return {version:hash.digest('hex').slice(0,20),modules,fileDigests:nextDigests};
}
const template=await readFile(resolve(root,'sw.js'),'utf8');
const {version,modules,fileDigests}=await workerFingerprint(
 out,
 template,
 buildIdentity,
 useBuildCache?{prevDigests:prevCacheEntry?.fileDigests??null,stat,fromHex:hex=>Buffer.from(hex,'hex')}:null
);
if(!bundles)for(const module of [
 './src/chunk-worker.mjs','./src/chunk-pipeline.mjs','./src/frame-budget.mjs','./src/frame-metrics.mjs',
 './src/spatial-grid.mjs','./src/frame-context.mjs',
 './src/render-pages.mjs','./src/render-batches.mjs','./src/resource-pool.mjs','./src/shadow-pass.mjs',
 './src/dealership-world.mjs','./src/taxi-ride-session.mjs','./src/fashion-barber.mjs',
 './src/phone-app-features.mjs',
 './src/changsha-milktea.mjs','./src/noodle-shop.mjs',
 './src/activity-coordinator.mjs','./src/overlay-manager.mjs',
 './src/driver-session.mjs','./src/housing-catalog.mjs','./src/garage-runtime.mjs','./src/beta-diagnostics.mjs',
 './src/venue-registry.mjs','./src/venue-runtime.mjs','./src/night-market.mjs',
 './src/order-sheet-ui.mjs','./src/voxel-wedge.mjs',
 './src/world-emote-pis-bridge.mjs','./src/world-ambient-transit-bridge.mjs',
 './vendor/three/addons/utils/BufferGeometryUtils.js',
]){
 if(!modules.includes(module))throw Error(`Missing required module from offline build: ${module}`);
}
const swVersionedAssets={
 './styles.css':bundles?bundles.cssHash:versionedAssets['./styles.css'],
 './assets/ui/home/landscape.webp':versionedAssets['./assets/ui/home/landscape.webp'],
 './assets/ui/home/portrait.webp':versionedAssets['./assets/ui/home/portrait.webp'],
};
for(const assetPath of Object.keys(swVersionedAssets)){
 if(template.split(`'${assetPath}'`).length!==3)throw Error(`Expected two sw.js injection points for ${assetPath}`);
}
const {isLazyBundleChunk}=await import('./lib/public-esm.mjs');
const lazyBundleChunkPattern=/\/chunk-(scenic-compounds-data|wuyi-circulation-plan|wuyi-indoor-retail|app-album|app-character-creator|app-guide|app-map|custom-postcard|postcard-zip)-[^/]+\.js$/;
const expansionLazyBundleChunkPattern=/\/chunk-(transit-ride-bridge|home-living-bridge|intercity-rail-bridge|precinct-life-bridge|expansion-panels-ui)-[^/]+\.js$/;
const publicInstallEntries=(bundles?.manifest.pageEntries.map(path=>'./'+path)??[])
 .filter(path=>!lazyBundleChunkPattern.test(path)&&!expansionLazyBundleChunkPattern.test(path)&&!isLazyBundleChunk(path));
let worker=template.replace("const VERSION = 'development'", "const VERSION = '"+version+"'")
 .replace(/\/\* buildModules \*\/ \[[^\]]*\]/,()=>JSON.stringify(bundles?Object.keys(bundles.manifest.files).map(path=>'./'+path):modules))
 .replace('/* publicEntries */ []',()=>JSON.stringify(publicInstallEntries))
 .replace('const SMALL_SHELL = false',`const SMALL_SHELL = ${target==='public'}`);
for(const [assetPath,assetHash] of Object.entries(swVersionedAssets)){
 worker=worker.replaceAll(`'${assetPath}'`,`'${assetPath}?v=${assetHash}'`);
}
if(worker===template||worker.includes('/* buildModules */'))throw Error('Missing service worker injection');
await writeFile(resolve(out,'sw.js'),worker);
buildInfo.cacheVersion=version;
await writeFile(resolve(out,'build-info.json'),JSON.stringify(buildInfo,null,2));
const html=await readFile(indexFile,'utf8');
if(!html.includes('</head>'))throw Error('Missing build metadata injection point');
await writeFile(indexFile,html.replace('</head>',()=>
 `  <script>window.__BLOCK_CHANGSHA_BUILD__ = ${JSON.stringify(buildInfo).replaceAll('<','\\u003c')};</script>\n</head>`));
// Windows cannot replace a populated directory in one rename. Publish only
// after validation, restore the old tree if the second rename fails, and clean
// up the rotated old snapshot afterwards so stale dist archives never pile up.
let trashDir=null;
if(values.out){
 await rename(out,live);
}else if(await existingDirectory(live)){
 if(await existingDirectory(previous)){
  trashDir=await mkdtemp(resolve(root,'build/dist.trash-'));
  await rename(previous,resolve(trashDir,'dist'));
 }
 await rename(live,previous);
 try{await rename(out,live);}
 catch(error){await rename(previous,live);throw error;}
}else await rename(out,live);
if(useBuildCache){
 try{
  const nextVersions={};
  // Keep previous live's cache entry (now in build/dist.prev) plus the newly published version.
  if(await existingDirectory(previous)){
   try{
    const rotatedInfo=JSON.parse(await readFile(resolve(previous,'build-info.json'),'utf8'));
    if(rotatedInfo?.cacheVersion&&buildCacheStore.versions[rotatedInfo.cacheVersion]){
     nextVersions[rotatedInfo.cacheVersion]=buildCacheStore.versions[rotatedInfo.cacheVersion];
    }
   }catch{
    // Ignore unreadable previous build-info.json.
   }
  }
  nextVersions[version]={subtrees:currentSubtrees,fileDigests};
  await writeFile(BUILD_CACHE_PATH,JSON.stringify({version:BUILD_CACHE_VERSION,versions:nextVersions}));
 }catch{
  // Non-fatal cache write error.
 }
}
if(trashDir){
 await rm(trashDir,{recursive:true,force:true,maxRetries:10,retryDelay:100}).catch(()=>{});
}
try{
 const buildEntries=await readdir(resolve(root,'build'),{withFileTypes:true});
 const staleTrash=buildEntries.filter(e=>e.isDirectory()&&e.name.startsWith('dist.trash-'));
 await runPool(staleTrash,4,e=>rm(resolve(root,'build',e.name),{recursive:true,force:true,maxRetries:5,retryDelay:100}).catch(()=>{}));
}catch{
 // Non-fatal cleanup error.
}
console.log(`Built ${live}; ${Object.keys(manifest.chunks).length} geographical chunks`);
