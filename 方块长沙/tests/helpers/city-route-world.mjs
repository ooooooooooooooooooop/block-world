import {readFileSync} from 'node:fs';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createSourceModelKit} from '../../src/source-model-sites.mjs';
import {createModelLibrary} from '../../src/model-assets.mjs';
import {withCompoundPlaces} from '../../src/scenic-compounds.mjs';
import {buildGraph} from '../../src/routes.mjs';
import {productionPlaces} from '../../src/city-experience.mjs';

export const file = path => new URL('../../'+path.replace(/^\//,''),import.meta.url);
const read = path => JSON.parse(readFileSync(file(path)));
let cityGraph;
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
      const data=readFileSync(file(url));
      return new GLTFLoader().parseAsync(data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),'');
    }})});
  // Real chunk assembly and eviction stay active throughout a repeated tour.
  const manifest={...read('data/world-manifest.json'),cacheLimit:20};
  const records=read('data/pois.json').records;
  const pois=productionPlaces(withCompoundPlaces(records));
  const graph=cityGraph??=buildGraph(read('data/graph.json'));
  const options={canvas,manifest,pois,rendererFactory,sourceModelFactory,
    buildingHeightEvidence:read('data/building-height-evidence.json'),
    buildingSourceSha256:read('data/building-assets.json').sourceSha256,
    buildingExteriorCatalog:read('data/building-exteriors.json'),
    publicAreas:read('data/public-areas.json'),environmentObjects:read('data/environment-objects.json')};
  return {options,manifest,graph,pois,records,addWall:wall=>{wallFixture=wall;}};
}
