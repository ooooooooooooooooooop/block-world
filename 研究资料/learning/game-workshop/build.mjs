// U15: package only runtime inputs; the output no longer needs node_modules.
import {mkdir, copyFile, readFile, writeFile} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const here=dirname(fileURLToPath(import.meta.url));
const threeBuild=dirname(createRequire(import.meta.url).resolve('three'));
const pkg=JSON.parse(await readFile(resolve(threeBuild,'../package.json'),'utf8'));
if(pkg.version!=='0.186.1') throw new Error(`Expected three 0.186.1, got ${pkg.version}`);
const output=resolve(here,'dist');
await mkdir(resolve(output,'vendor'),{recursive:true});
await mkdir(resolve(output,'assets'),{recursive:true});
const runtime=['index.html','styles.css','config.mjs','core.mjs','storage.mjs','world.mjs','app.mjs','hello.html','hello.mjs','lesson.html','lesson.mjs'];
for(const name of runtime) await copyFile(resolve(here,name),resolve(output,name));
for(const name of ['three.module.js','three.core.js']) await copyFile(resolve(threeBuild,name),resolve(output,'vendor',name));
for(const name of ['loaders/GLTFLoader.js','utils/BufferGeometryUtils.js','utils/SkeletonUtils.js']) {await mkdir(dirname(resolve(output,'vendor/addons',name)),{recursive:true});await copyFile(resolve(threeBuild,'../examples/jsm',name),resolve(output,'vendor/addons',name));}
await copyFile(resolve(threeBuild,'../LICENSE'),resolve(output,'vendor/THREE-LICENSE.txt'));
for(const name of ['checker.png','window.png','column.gltf']) await copyFile(resolve(here,'assets',name),resolve(output,'assets',name));
await writeFile(resolve(output,'BUILD.json'),JSON.stringify({version:'1.0.0',three:pkg.version,runtime,notes:'Serve this directory over HTTP. Local-only progress and photo storage.'},null,2));
console.log('Built standalone dist. Preview: node server.mjs --dist');
