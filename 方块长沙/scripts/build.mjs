import {cp,mkdir,readFile,writeFile,readdir,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
const root=process.cwd(),out=resolve(root,'dist');
for(const family of ['city-kit','landmarks']){
 const base='assets/models/'+family,catalog=JSON.parse(await readFile(resolve(root,base,'catalog.json'),'utf8'));
 for(const item of [...catalog.models.map(model=>({path:model.url.replace('/'+base+'/',''),sha256:model.sha256})),...catalog.dependencies]){
  const path=resolve(root,base,item.path);
  if(!path.startsWith(resolve(root,base)+'/')&&!path.startsWith(resolve(root,base)+'\\'))throw new Error('Model dependency escapes asset directory');
  const hash=createHash('sha256').update(await readFile(path)).digest('hex');
  if(hash!==item.sha256)throw new Error(`Model source changed without catalog update: ${item.path}`);
 }
}
await mkdir(out,{recursive:true});
for(const item of ['index.html','styles.css','src','assets'])await cp(resolve(root,item),resolve(out,item),{recursive:true});
await mkdir(resolve(out,'data'),{recursive:true});
for(const item of ['pois.json','pois.csv','sources.json','world-manifest.json','graph.json','map.json','data-report.json','building-assets.json','building-assemblies.json','building-height-evidence.json','building-exteriors.json','urban-boundary.geojson','urban-scope-source.json','road-profiles.json','road-dimensions.json','water-bodies.json','public-areas.json'])await cp(resolve(root,'data',item),resolve(out,'data',item));
const evidenceData = JSON.parse(await readFile(resolve(out, 'data/building-height-evidence.json'), 'utf8'));
evidenceData._validated = true;
await writeFile(resolve(out, 'data/building-height-evidence.json'), JSON.stringify(evidenceData));
const manifest=JSON.parse(await readFile(resolve(root,'data/world-manifest.json'),'utf8'));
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
  await cp(resolve(root,binding.catalogFile),resolve(out,binding.catalogFile));
}
if(createHash('sha256').update(await readFile(resolve(root,'data/road-profiles.json'))).digest('hex')!==manifest.roadSections?.profilesSha256)throw new Error('Road profiles changed: regenerate urban data before building.');
if(manifest.roadSections?.elevationsFile){
  const binding=manifest.roadSections;if(binding.elevationsFile!=='data/bridge-elevations.json')throw new Error('Unsupported bridge elevation evidence path');
  const bytes=await readFile(resolve(root,binding.elevationsFile));if(createHash('sha256').update(bytes).digest('hex')!==binding.elevationsSha256)throw new Error('Bridge elevation evidence changed without manifest binding');
  await cp(resolve(root,binding.elevationsFile),resolve(out,binding.elevationsFile));
}
if(createHash('sha256').update(await readFile(resolve(root,'data/water-bodies.json'))).digest('hex')!==manifest.waterBodies?.catalogSha256)throw new Error('Water definitions changed: regenerate urban data before building.');
const chunksOut=resolve(out,'data/chunks');await mkdir(chunksOut,{recursive:true});
for(const [key,path] of Object.entries(manifest.chunks)){
  if(!/^-?\d+_-?\d+$/.test(key)||path!==`data/chunks/${key}.json`)throw new Error('Unsafe chunk path: '+path);
  await cp(resolve(root,path),resolve(out,path));
}
// Remove only obsolete, strictly named generated JSON files in this exact build directory.
for(const name of await readdir(chunksOut))if(/^-?\d+_-?\d+\.json$/.test(name)&&!manifest.chunks[name.slice(0,-5)])await rm(resolve(chunksOut,name));
await mkdir(resolve(out,'vendor/three'),{recursive:true});
for(const name of ['three.module.js','three.core.js'])await cp(resolve(root,'node_modules/three/build',name),resolve(out,'vendor/three',name));
await cp(resolve(root,'node_modules/three/LICENSE'),resolve(out,'vendor/three/LICENSE'));
for(const path of ['loaders/GLTFLoader.js','utils/BufferGeometryUtils.js','utils/SkeletonUtils.js']){
  await mkdir(resolve(out,'vendor/three/addons',path,'..'),{recursive:true});
  await cp(resolve(root,'node_modules/three/examples/jsm',path),resolve(out,'vendor/three/addons',path));
}
await writeFile(resolve(out,'build-info.json'),JSON.stringify({builtAt:new Date().toISOString(),schemaVersion:1,chunks:Object.keys(manifest.chunks).length},null,2));
console.log(`Built ${out}; ${Object.keys(manifest.chunks).length} geographical chunks`);
