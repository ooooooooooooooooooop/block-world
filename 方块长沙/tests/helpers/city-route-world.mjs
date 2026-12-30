import {readFileSync} from 'node:fs';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createSourceModelKit} from '../../src/source-model-sites.mjs';
import {createModelLibrary} from '../../src/model-assets.mjs';
import {withCompoundPlaces} from '../../src/scenic-compounds.mjs';
import {buildGraph} from '../../src/routes.mjs';
import {productionPlaces} from '../../src/city-experience.mjs';

export const file = path => new URL('../../'+path.replace(/^\//,''),import.meta.url);
const jsonCache = new Map();
const binaryCache = new Map();
const read = path => {
  let cached = jsonCache.get(path);
  if (cached === undefined) {
    cached = JSON.parse(readFileSync(file(path)));
    jsonCache.set(path, cached);
  }
  return cached;
};
const readBytes = path => {
  let cached = binaryCache.get(path);
  if (cached === undefined) {
    cached = readFileSync(file(path));
    binaryCache.set(path, cached);
  }
  return cached;
};
let cityGraph;
let basePois;
const getCityGraph = () => (cityGraph ??= buildGraph(read('data/graph.json')));
const getBasePois = () => (basePois ??= productionPlaces(withCompoundPlaces(read('data/pois.json').records)));

function defineLazy(target, key, compute) {
  Object.defineProperty(target, key, {
    enumerable: true,
    configurable: true,
    get() {
      const value = compute();
      Object.defineProperty(this, key, { value, writable: true, enumerable: true, configurable: true });
      return value;
    },
    set(value) {
      Object.defineProperty(this, key, { value, writable: true, enumerable: true, configurable: true });
    },
  });
}

export const rendererFactory = () => ({
  shadowMap:{},xr:{enabled:false},capabilities:{getMaxAnisotropy:()=>1},
  state:{buffers:{depth:{getReversed:()=>false}}},getRenderTarget:()=>null,
  getActiveCubeFace:()=>0,getActiveMipmapLevel:()=>0,getClearColor:color=>color.setHex(0),
  render(){},setRenderTarget(){},clearDepth(){},setPixelRatio(){},setSize(){},dispose(){},
});

export function fixture(t){
  const gradient={addColorStop(){}};
  const drawing=new Proxy({measureText:text=>({width:text.length*10})},{get:(object,key)=>object[key]??(()=>gradient)});
  let wallFixture;
  const fetch=globalThis.fetch;
  // A mock call log would retain every streamed chunk response until the
  // test ends, including responses for chunks the world already evicted.
  globalThis.fetch=async path=>{
    const url=file(String(path));
    if(url.href!==wallFixture?.url.href)return new Response(readFileSync(url));
    const chunk=JSON.parse(readFileSync(url));
    chunk.buildings.push(wallFixture.building);
    return Response.json(chunk);
  };
  t.after(()=>{globalThis.fetch=fetch;});
  const document=globalThis.document;
  globalThis.document={createElement:()=>({getContext:()=>drawing})};
  t.after(()=>{if(document)globalThis.document=document;else delete globalThis.document;});
  const canvas={style:{},ownerDocument:{defaultView:{innerWidth:800,innerHeight:600}},width:800,height:600};
  const sourceModelFactory=options=>createSourceModelKit({...options,loadModels:({catalogUrl,anisotropy})=>
    createModelLibrary(read(catalogUrl),{anisotropy,load:url=>{
      const data=readBytes(url);
      return new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
    }})});
  // Real chunk assembly and eviction stay active throughout a repeated tour.
  // Heavy read-only catalogs and the 13 MB road graph load lazily on first access
  // and share parsed snapshots across tests in the same process.
  let manifestValue;
  let recordsValue;
  let poisValue;
  const getManifest=()=>manifestValue??={...read('data/world-manifest.json'),cacheLimit:20};
  const getRecords=()=>recordsValue??=[...read('data/pois.json').records];
  const getPois=()=>poisValue??=[...getBasePois()];
  const options={canvas,rendererFactory,sourceModelFactory};
  defineLazy(options,'manifest',getManifest);
  defineLazy(options,'pois',getPois);
  defineLazy(options,'buildingHeightEvidence',()=>read('data/building-height-evidence.json'));
  defineLazy(options,'buildingSourceSha256',()=>read('data/building-assets.json').sourceSha256);
  defineLazy(options,'buildingExteriorCatalog',()=>read('data/building-exteriors.json'));
  defineLazy(options,'publicAreas',()=>read('data/public-areas.json'));
  defineLazy(options,'environmentObjects',()=>read('data/environment-objects.json'));
  const result={options,addWall:wall=>{wallFixture=wall;}};
  defineLazy(result,'manifest',getManifest);
  defineLazy(result,'graph',getCityGraph);
  defineLazy(result,'pois',getPois);
  defineLazy(result,'records',getRecords);
  return result;
}
