import {readFileSync,mkdirSync,writeFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';

const dataArgument=process.argv.indexOf('--data-dir'),dataDir=dataArgument>=0?process.argv[dataArgument+1]:'data';
if(!dataDir||!resolve(dataDir).startsWith(resolve('.')+'/')&&!resolve(dataDir).startsWith(resolve('.')+'\\'))throw new Error('Asset data must be within the project workspace');
const sha=value=>createHash('sha256').update(value).digest('hex');

const ASSET_CHECK_CACHE_VERSION=1;
const ASSET_CHECK_CACHE_PATH=resolve('build/.asset-check-cache.json');
const useAssetCheckCache=!process.argv.includes('--output')&&!process.argv.includes('--no-cache')&&process.env.BLOCK_CHANGSHA_NO_BUILD_CACHE!=='1'&&dataDir==='data';
const CORE_INPUT_PATHS=[
  'scripts/check-building-assets.mjs',
  'scripts/compile_scenic_architecture.py',
  'scripts/source_registration.py',
  'src/scenic-data.mjs',
  'src/scenic-compounds-data.mjs',
  'src/building-assets.mjs',
  'src/wuyi-heights.mjs',
  'src/building-dimensions.mjs',
  'src/building-facade.mjs',
  'src/building-exteriors.mjs',
  'src/pixel-surfaces.mjs',
  'src/wuyi-massing.mjs',
  'src/wuyi-circulation-plan.mjs',
  'src/wuyi-indoor-retail.mjs',
  'data/graph.json',
  'data/ifs-source-registration.json',
  'data/world-manifest.json',
  'data/building-height-evidence.json',
  'data/building-exteriors.json',
  'data/building-assets.json',
  'data/building-assemblies.json',
  'data/raw/changsha-world.osm.json',
];

function computeAssetCheckFingerprint(manifestChunks,extraPaths=[]){
  const hash=createHash('sha256').update(`v${ASSET_CHECK_CACHE_VERSION}\n`);
  const allPaths=new Set(CORE_INPUT_PATHS);
  for(const key of Object.keys(manifestChunks).sort())allPaths.add(manifestChunks[key]);
  for(const p of extraPaths)allPaths.add(p);
  for(const rel of [...allPaths].sort()){
    try{
      const st=statSync(rel);
      hash.update(`${rel}:${st.size}:${st.mtimeMs}\n`);
    }catch(error){
      if(error.code==='ENOENT')hash.update(`${rel}:ENOENT\n`);
      else return null;
    }
  }
  return hash.digest('hex');
}

const activeManifest=JSON.parse(readFileSync(`${dataDir}/world-manifest.json`));
if(useAssetCheckCache){
  try{
    const cached=JSON.parse(readFileSync(ASSET_CHECK_CACHE_PATH,'utf8'));
    if(cached?.version===ASSET_CHECK_CACHE_VERSION&&cached.passed===true&&typeof cached.stdout==='string'&&Array.isArray(cached.extraInputs)){
      const fp=computeAssetCheckFingerprint(activeManifest.chunks??{},cached.extraInputs);
      if(fp&&fp===cached.fingerprint){
        if(cached.warnMissingOsm)console.warn('Missing data/raw/changsha-world.osm.json: original OSM identity and source tags cannot be verified.');
        console.log(cached.stdout);
        process.exit(0);
      }
    }
  }catch{
    // Cache miss or corrupt cache: fall through to full validation.
  }
}

const [
  {SCENIC_DATA},
  {SCENIC_COMPOUNDS},
  {resolveBuildingAsset},
  {resolveWuyiHeight},
  {validateBuildingHeightEvidence},
  {createBuildingGeometry,createBuildingKit},
  {validateBuildingExteriors},
  {createPixelPalette},
  {IFS_MASSING},
  {IFS_CIRCULATION},
  {IFS_INDOOR_RETAIL},
]=await Promise.all([
  import('../src/scenic-data.mjs'),
  import('../src/scenic-compounds-data.mjs'),
  import('../src/building-assets.mjs'),
  import('../src/wuyi-heights.mjs'),
  import('../src/building-dimensions.mjs'),
  import('../src/building-facade.mjs'),
  import('../src/building-exteriors.mjs'),
  import('../src/pixel-surfaces.mjs'),
  import('../src/wuyi-massing.mjs'),
  import('../src/wuyi-circulation-plan.mjs'),
  import('../src/wuyi-indoor-retail.mjs'),
]);
if(SCENIC_DATA.graphSha256!==sha(readFileSync(`${dataDir}/graph.json`)))throw new Error('Scenic route source changed: recompile native scenic routes before building');
for(const [path,hash]of Object.entries(SCENIC_COMPOUNDS.inputChunks))if(hash!==sha(readFileSync(path)))throw new Error('Scenic architecture source changed: run scripts/compile_scenic_architecture.py');
if(SCENIC_COMPOUNDS.compilerSha256!==sha(readFileSync('scripts/compile_scenic_architecture.py')))throw new Error('Scenic architecture compiler changed: recompile its source data');
const registrationSha=sha(readFileSync('data/ifs-source-registration.json')),registrationCodeSha=sha(readFileSync('scripts/source_registration.py'));
for(const registration of [IFS_MASSING.reference.calibration,IFS_CIRCULATION.sourceRegistration,IFS_INDOOR_RETAIL.calibration]){
 if(registration?.sha256!==registrationSha||registration.implementationSha256!==registrationCodeSha)throw new Error('Source registration changed: regenerate massing, circulation and retail together before building');
}
let rawBytes;
try {
  rawBytes=readFileSync('data/raw/changsha-world.osm.json');
} catch(error) {
  if(error.code!=='ENOENT')throw error;
  console.warn('Missing data/raw/changsha-world.osm.json: original OSM identity and source tags cannot be verified.');
}
const rawSourceVerified=rawBytes!==undefined;
const sourceSha256=rawSourceVerified?sha(rawBytes):null;
const raw=rawSourceVerified?JSON.parse(rawBytes):null,sources=new Map();
const heightEvidence=validateBuildingHeightEvidence(JSON.parse(readFileSync(`${dataDir}/building-height-evidence.json`)));
if(rawSourceVerified&&heightEvidence.sourceSha256!==sourceSha256)throw new Error('Building height evidence belongs to a different OSM snapshot; reimport before building');
if(rawSourceVerified)for(const [kind,field]of [['way','ways'],['relation','relations']])for(const row of raw[field])if(row.tags?.building||row.tags?.['building:part'])sources.set(`${kind}/${row.id}`,row);
const report={schemaVersion:1,sourceSha256,instances:0,sourceEntities:0,chunksWithBuildings:0,
  families:{},raisedInstances:0,canonicalInstances:0,canonicalFrames:0,cutWallTrianglesRemoved:0,
  checkedCanonicalGeometry:0,volumeInstances:0,volumeSourceKeys:[],rejectedExistingFootprints:[],errors:[],realCases:[],crossChunkSample:null,
  limitation:'Validates the existing building snapshot and shared production contract; not all-city completeness or real-scene fidelity.'};
const entities=new Set(),frames=new Map(),caseChoices=new Map(),surfaces=createPixelPalette(),kit=createBuildingKit({surfaces});
const adoptedHeightKeys=new Set(),remainingDefaultKeys=new Set(),heightFrames=new Map();let adoptedHeightInstances=0;
for(const key of Object.keys(heightEvidence.entries))if(rawSourceVerified&&!sources.has(key))throw new Error(`Height estimate has no typed source ${key}`);
function candidateRoad(chunk,target){
  const choices=[];
  for(const road of chunk.roads??[])for(let i=1;i<road.points.length;i++){
    const a=road.points[i-1],b=road.points[i],dx=b[0]-a[0],dz=b[2]-a[2],length=dx*dx+dz*dz;if(length<1)continue;
    const t=Math.max(0,Math.min(1,((target.x-a[0])*dx+(target.z-a[2])*dz)/length)),x=a[0]+dx*t,z=a[2]+dz*t,distance=Math.hypot(x-target.x,z-target.z);
    if(distance>=18&&distance<110)choices.push({x,z,distance,roadId:road.id});
  }
  return choices.sort((a,b)=>Math.abs(a.distance-45)-Math.abs(b.distance-45)).slice(0,8);
}
const volumeKeys=new Set(),volumeFrames=new Map();
const terrainGrading=activeManifest.terrain?.grading,gradePadding=activeManifest.chunkSize/((activeManifest.terrain?.sourceResolution??17)-1);
const exteriorBytes=readFileSync(`${dataDir}/building-exteriors.json`),exteriorCatalog=validateBuildingExteriors(JSON.parse(exteriorBytes),heightEvidence.sourceSha256),chunkIdentities=[];
if(sha(exteriorBytes)!==activeManifest.buildingExteriors?.catalogSha256)throw new Error('Building exterior catalog differs from manifest; regenerate source surface plans');
for(const key of Object.keys(activeManifest.chunks).sort()){
  if(!/^-?\d+_-?\d+$/.test(key)||activeManifest.chunks[key]!==`data/chunks/${key}.json`)throw new Error('Unsafe active chunk path');
  const filename=key+'.json';
  const chunkBytes=readFileSync(`${dataDir}/chunks/${filename}`),chunk=JSON.parse(chunkBytes);chunkIdentities.push(`${key}:${sha(chunkBytes)}\n`);if(!chunk.buildings?.length)continue;report.chunksWithBuildings++;
  const origin={originX:chunk.ix*1024,originZ:chunk.iz*1024};
  for(const b of chunk.buildings){
    report.instances++;const key=b.assetSource?.key,row=sources.get(key);entities.add(key);
    const d=b.baseDatum;
    if(d&&terrainGrading?.fields.some(f=>d.x>=f.bounds.minX-gradePadding&&d.x<=f.bounds.maxX+gradePadding&&d.z>=f.bounds.minZ-gradePadding&&d.z<=f.bounds.maxZ+gradePadding)&&
       (d.terrainGrading?.datum!==terrainGrading.datum||!Number.isFinite(d.terrainGrading?.correction)))report.errors.push({key,error:'building ground grading missing or mismatched'});
    if(rawSourceVerified&&!row){report.errors.push({chunk:chunk.key,id:b.id,error:'unresolved source asset'});continue;}
    if(b.assetSource.schemaVersion!==1||b.assetSource.independentMeasurement!==false)report.errors.push({key,error:'invalid source status/schema'});
    if(row)for(const [tag,value]of Object.entries(b.assetSource.tags))if(row.tags[tag]!==value)report.errors.push({key,tag,error:'source tag altered'});
    if(row&&b.assetSource.tags.building!==row.tags.building)report.errors.push({key,error:'source building type missing'});
    const asset=resolveBuildingAsset(b),dimensions=resolveWuyiHeight(b,heightEvidence);report.families[asset.family]=(report.families[asset.family]??0)+1;
    if(dimensions.decision==='external-height-estimate'){
      adoptedHeightInstances++;adoptedHeightKeys.add(key);
      if(b.heightSource!=='default-estimate'||dimensions.sourceHeightMeters!=null||dimensions.levels!=null||b.structure)report.errors.push({key,error:'external estimate replaced a source claim or derived volume'});
    }else if(b.heightSource==='default-estimate'&&dimensions.heightMeters===6)remainingDefaultKeys.add(key);
    if(heightFrames.has(key)&&heightFrames.get(key)!==dimensions.heightMeters)report.errors.push({key,error:'cross-chunk adopted height mismatch'});
    heightFrames.set(key,dimensions.heightMeters);
    if(b.structure){
      report.volumeInstances++;volumeKeys.add(key);
      if(!b.volumeBounds||!b.facadeBounds||!b.facadeFootprint||!b.baseDatum||b.structure.sourceKey!==key)report.errors.push({key,error:'incomplete derived volume contract'});
      const parentKey=b.structure.parentKey??key,group=volumeFrames.get(parentKey)??[];group.push(b.baseDatum);volumeFrames.set(parentKey,group);
    }
    if(dimensions.minHeightMeters>0)report.raisedInstances++;
    if(b.sourceFootprint){
      report.canonicalInstances++;
      if(!b.baseDatum||![b.baseDatum.x,b.baseDatum.z,b.baseDatum.elevation].every(Number.isFinite))report.errors.push({key,error:'missing canonical datum'});
      const frameKey=`${key}:${sha(JSON.stringify(b.sourceFootprint))}`;
      const frame=frames.get(frameKey)??[];frame.push({chunk:chunk.key,datum:b.baseDatum});frames.set(frameKey,frame);
      const produced=createBuildingGeometry(b,origin,dimensions);
      if(produced.rejection){report.rejectedExistingFootprints.push({chunk:chunk.key,...produced.rejection});continue;}
      const mesh=kit.create(b,produced.geometry,0,origin,dimensions);report.checkedCanonicalGeometry++;
      report.cutWallTrianglesRemoved+=mesh.userData.building.chunkCutWallTrianglesRemoved;
      const p=mesh.geometry.attributes.position,n=mesh.geometry.attributes.normal,u=mesh.geometry.attributes.uv;
      if(![...p.array,...u.array].every(Number.isFinite))report.errors.push({key,error:'non-finite generated geometry'});
      mesh.geometry.computeBoundingBox();
      if(Math.abs(mesh.geometry.boundingBox.max.y-(dimensions.geometryTopMeters??dimensions.heightMeters))>.0001||Math.abs(mesh.geometry.boundingBox.min.y-dimensions.minHeightMeters)>.0001)report.errors.push({key,error:'vertical geometry/source mismatch'});
      if(!report.crossChunkSample&&frame.length>1)report.crossChunkSample={key,sourceFootprint:b.sourceFootprint,frames:frame};
      mesh.geometry.dispose();
    }
    if(['residential','commercial','industrial','civic','shelter'].includes(asset.family)&&!caseChoices.has(asset.family)){
      if(asset.family!=='shelter'&&((b.heightSource==='default-estimate'&&dimensions.decision!=='external-height-estimate')||dimensions.heightMeters>65||dimensions.heightMeters<10))continue;
      const xs=b.polygon.map(p=>p[0]),zs=b.polygon.map(p=>p[1]),target={x:(Math.min(...xs)+Math.max(...xs))/2,z:(Math.min(...zs)+Math.max(...zs))/2};
      if(Math.hypot(target.x+2795,target.z-94)<2500)continue;
      const viewpoints=candidateRoad(chunk,target);if(!viewpoints.length)continue;
      caseChoices.set(asset.family,{family:asset.family,key,id:b.id,name:b.name,chunk:chunk.key,target,viewpoints,
        heightMeters:dimensions.heightMeters,minHeightMeters:dimensions.minHeightMeters,heightDecision:dimensions.decision,
        sourceTags:b.assetSource.tags,verification:'real source footprint/type; authored facade; saved-state QA checkpoints, not continuous journey'});
    }
  }
}
if(sha(chunkIdentities.join(''))!==exteriorCatalog.chunksSha256||exteriorCatalog.chunksSha256!==activeManifest.buildingExteriors.chunksSha256)throw new Error('Building exterior plans refer to a different active chunk snapshot');
report.exteriorPlans={...exteriorCatalog.counts,catalogSha256:sha(exteriorBytes),chunksSha256:exteriorCatalog.chunksSha256};
report.sourceEntities=entities.size;report.canonicalFrames=frames.size;
report.heightEvidence={...(rawSourceVerified?{}:{sourceVerified:false}),provider:heightEvidence.provider,license:heightEvidence.license,catalogSourceEntities:Object.keys(heightEvidence.entries).length,
  adoptedSourceEntities:adoptedHeightKeys.size,adoptedInstances:adoptedHeightInstances,remainingDefaultSourceEntities:remainingDefaultKeys.size,
  higherPriorityDecisions:Object.keys(heightEvidence.entries).filter(key=>entities.has(key)&&!adoptedHeightKeys.has(key)),
  outsideActiveScopeSourceEntities:Object.keys(heightEvidence.entries).filter(key=>!entities.has(key)).length};
for(const [key,frame]of frames)if(frame.some(v=>JSON.stringify(v.datum)!==JSON.stringify(frame[0].datum)))report.errors.push({key,error:'cross-chunk datum mismatch',frame});
for(const [key,frames]of volumeFrames)if(frames.some(v=>JSON.stringify(v)!==JSON.stringify(frames[0])))report.errors.push({key,error:'assembly shared datum mismatch'});
report.volumeSourceKeys=[...volumeKeys].sort();
const metadata=JSON.parse(readFileSync(`${dataDir}/building-assets.json`));
if(metadata.sourceSha256!==heightEvidence.sourceSha256||metadata.instances!==report.instances)report.errors.push({error:'asset report/source snapshot mismatch'});
if(metadata.buildingVolumeSchemaVersion){
  const catalogue=JSON.parse(readFileSync(`${dataDir}/building-assemblies.json`));
  if(catalogue.sourceSha256!==heightEvidence.sourceSha256||catalogue.parts.length!==metadata.sourceParts)report.errors.push({error:'volume catalogue/source mismatch'});
  for(const part of catalogue.parts)if(part.hasUsableDimensions&&!entities.has(part.key)&&!part.conflicts?.length)report.errors.push({key:part.key,error:'resolved source part missing from produced solids'});
  if(rawSourceVerified&&catalogue.parts.some(p=>!sources.has(p.key)))report.errors.push({error:'catalogue part missing from original intermediate source'});
}
report.realCases=[...caseChoices.values()];report.passed=report.errors.length===0;kit.dispose();surfaces.dispose();
if(process.argv.includes('--output')){
  const folder=process.argv[process.argv.indexOf('--output')+1];if(!folder)throw new Error('Missing output path');mkdirSync(folder,{recursive:true});
  writeFileSync(`${folder}/asset-audit.json`,JSON.stringify(report,null,2));
  writeFileSync(`${folder}/real-asset-cases.json`,JSON.stringify(report.realCases,null,2));
}
const stdoutLine=JSON.stringify({...report,realCases:report.realCases.map(c=>({family:c.family,key:c.key,chunk:c.chunk})),crossChunkSample:report.crossChunkSample?.key});
console.log(stdoutLine);
if(useAssetCheckCache&&report.passed){
  try{
    const extraInputs=Object.keys(SCENIC_COMPOUNDS.inputChunks??{}).sort();
    const fp=computeAssetCheckFingerprint(activeManifest.chunks??{},extraInputs);
    if(fp){
      mkdirSync(resolve('build'),{recursive:true});
      writeFileSync(ASSET_CHECK_CACHE_PATH,JSON.stringify({
        version:ASSET_CHECK_CACHE_VERSION,
        fingerprint:fp,
        extraInputs,
        passed:true,
        warnMissingOsm:!rawSourceVerified,
        stdout:stdoutLine,
      }));
    }
  }catch{
    // Non-fatal cache write error.
  }
}
if(!report.passed)process.exitCode=1;
