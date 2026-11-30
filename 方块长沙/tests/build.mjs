import {readFile,writeFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {validateBuildingHeightEvidence} from '../src/building-dimensions.mjs';
const manifest=JSON.parse(await readFile('data/world-manifest.json','utf8'));
const files=['index.html','styles.css','src/app.mjs','src/world.mjs','src/geo.mjs','src/routes.mjs','src/landmarks.mjs','src/wuyi.mjs','src/wuyi-data.mjs','data/pois.json','data/pois.csv','data/sources.json','data/world-manifest.json','data/graph.json','data/map.json','data/data-report.json',...Object.values(manifest.chunks)];
files.push('data/urban-boundary.geojson','data/urban-scope-source.json','data/road-profiles.json','data/water-bodies.json');
files.push('data/authoring/orange-tip.json');
const pwaManifest=JSON.parse(await readFile('manifest.webmanifest','utf8'));
files.push('manifest.webmanifest','sw.js',...pwaManifest.icons.map(icon=>icon.src.replace(/^\.\//,'')));
if(manifest.environmentObjects)files.push(manifest.environmentObjects.catalogFile);
assert.equal((await readdir('dist/data/chunks')).filter(f=>f.endsWith('.json')).length,Object.keys(manifest.chunks).length,'Build still contains obsolete region chunks');
async function tree(path){const files=[];for(const entry of await readdir(path,{withFileTypes:true})){const name=path+'/'+entry.name;if(entry.isDirectory())files.push(...await tree(name));else files.push(name);}return files;}
files.push('data/building-height-evidence.json','data/building-exteriors.json',...await tree('assets'),...(await tree('src')).filter(path=>path.endsWith('.mjs')));
const hash=b=>createHash('sha256').update(b).digest('hex');
const checkedFiles=[...new Set(files)];
for(const path of checkedFiles){
 const source=await readFile(path),built=await readFile('dist/'+path);
 if(path==='data/building-height-evidence.json'){
  const {_validated,...payload}=JSON.parse(built);assert.equal(_validated,true,'Built height evidence must carry the explicit build validation mark');
  assert.deepEqual(payload,JSON.parse(source),'Prevalidated height evidence changed source data');
  validateBuildingHeightEvidence(payload); // Recheck the actual rows without trusting the serialized mark.
 }else assert.equal(hash(source),hash(built),'Build copy differs: '+path);
}
for(const path of ['three.module.js','three.core.js'])assert.equal(hash(await readFile('node_modules/three/build/'+path)),hash(await readFile('dist/vendor/three/'+path)));
for(const path of ['loaders/GLTFLoader.js','utils/BufferGeometryUtils.js','utils/SkeletonUtils.js'])assert.equal(hash(await readFile('node_modules/three/examples/jsm/'+path)),hash(await readFile('dist/vendor/three/addons/'+path)));
assert.equal(hash(await readFile('node_modules/three/LICENSE')),hash(await readFile('dist/vendor/three/LICENSE')));
await (await import('node:fs/promises')).mkdir('build/validation',{recursive:true});
await writeFile('build/validation/build-check.json',JSON.stringify({checkedAt:new Date().toISOString(),passed:true,comparedFiles:checkedFiles.length+6,terrainChunks:Object.keys(manifest.chunks).length,method:'source/build SHA-256 equality for runtime source, assets and chunks; built height evidence checks the explicit _validated mark, exact remaining source payload and full row validation; Three.js core, addons and license included'},null,2));
console.log('PASS: all '+(checkedFiles.length+6)+' build files match source, including '+Object.keys(manifest.chunks).length+' geographical chunks');
