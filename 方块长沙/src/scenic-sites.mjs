import {rectangleFrame} from './building-roofs.mjs';
import {createBuildingLevels} from './building-levels.mjs';
import {regionContains} from './surface-openings.mjs';
import {COMPOUND_BINDINGS} from './scenic-compounds.mjs';

const sharedLandings=new Map(COMPOUND_BINDINGS.flatMap(s=>(s.peerLandings??[]).map(p=>[p.sourceKey,{...p,objectId:s.objectId,compoundId:s.id}])));

// Compound identities and component outlines are separate source records.
// Current anonymous building keys never inherit a guessed individual hall name.
export const SCENIC_HERITAGE_BINDINGS=Object.freeze({
  lushan:{id:'lushan-temple',objectId:'osm:way/532664601',poiId:'cs-prd-7b295601e3',name:'麓山寺',
    sourceKeys:['1546322222','1546322221','1545897807','1545897805','1545897806','1545897808'].map(n=>'way/'+n),
    source:'https://whhlyt.hunan.gov.cn/ggwh/201408/t20140804_5430589.html',photo:'https://commons.wikimedia.org/wiki/File:Lushan_Temple_20230904.jpg',
    main:'way/1545897805',palette:{roof:0x686b65,wood:0x883d32,wall:0xbdb7a6,stone:0xd0ccbd},mainRoof:0xbd893b},
  yunlu:{id:'yunlu-palace',objectId:'osm:way/532664606',poiId:'cs-prd-d54d76d804',name:'云麓宫',
    sourceKeys:['1545897816','1545897817','1545897809','1545897811','1545897812','1545897810','1546322223'].map(n=>'way/'+n),
    source:'https://history.sysu.edu.cn/node/857',photo:'https://commons.wikimedia.org/wiki/File:Yunlu_Palace5.jpg',
    main:'way/1545897817',palette:{roof:0x68716b,wood:0x923e35,wall:0xd4cfc1,stone:0xb6b4a8}},
  wangjiang:{id:'orange-wangjiang',objectId:'osm:way/1546045032',poiId:'scene:osm:way/1546045032',name:'望江亭',
    sourceKeys:['1546045032','1546045035','1546045036'].map(n=>'way/'+n),main:'way/1546045032',
    source:'https://hunan.voc.com.cn/news/202311/22543837.html',photo:'https://hunan.voc.com.cn/news/202311/22543837.html',
    palette:{roof:0xbd893b,wood:0x543c31,wall:0xc5bfb0,stone:0xd5d0bf}}
});
// The outer wall, column foot and public centreline describe one colonnade.
// These are photo-informed construction estimates on the retained footprint.
const hallLayout={columnInset:.45,columnRadius:.22,footOverhang:.08,wallInset:2.35,wallProjection:.235};
hallLayout.clearWidth=hallLayout.wallInset-hallLayout.wallProjection-hallLayout.columnInset-hallLayout.columnRadius-hallLayout.footOverhang;
hallLayout.centreInset=(hallLayout.wallInset-hallLayout.wallProjection+hallLayout.columnInset+hallLayout.columnRadius+hallLayout.footOverhang)/2;
Object.freeze(hallLayout);

export function scenicHeritageSites(entry,data){
  const sites=[];
  for(const binding of Object.values(SCENIC_HERITAGE_BINDINGS))for(const building of data.buildings??[]){
    const sourceKey=building.assetSource?.key;if(!binding.sourceKeys.includes(sourceKey))continue;
    const frame=rectangleFrame(building.polygon);if(!frame)throw new RangeError('Scenic source hall changed from rectangular outline: '+sourceKey);
    const main=sourceKey===binding.main,open=binding.id==='orange-wangjiang',double=open?main:binding.id==='lushan-temple'&&main,shared=sharedLandings.get(sourceKey);
    if(shared&&shared.objectId!==binding.objectId)throw new RangeError('Shared hall landing belongs to another place');
    const id=binding.id+'-'+building.id,u=frame.halfU,v=frame.halfV;
    const eave=open?(main?5.1:3.2):(main?5.7:4.4),top=double?(open?11.2:11.8):eave+(open?2.1:2.6);
    const bands=[['public-floor',0,'floor'],['lower-eave',eave],...(double?[['upper-wall',eave+1.7],['upper-eave',eave+3.0]]:[]),['roof-top',top]];
    const roofs=[{id:'lower',sourceKey,halfU:u+.25,halfV:v+.25,from:'lower-eave',to:double?'upper-wall':'roof-top',innerU:open?0:u*.52,innerV:open?0:0,gable:!open,cornerLift:open?.65:.5}];
    if(double)roofs.push({id:'upper',sourceKey,halfU:u*.72,halfV:v*.72,from:'upper-eave',to:'roof-top',innerU:open?0:u*.42,innerV:0,gable:!open,cornerLift:.5});
    const width=open?2.4:1.5,terrainCandidates=[];
    // An empty endpoint alone does not reserve a flight. Keep the whole
    // approach envelope outside peer source footprints, then let the finished
    // terrain and actual tread dimensions choose among these candidates.
    for(const run of [2.8,3.6,4.4,5.2,6,6.8,7.6,8.4,9.2,10,10.8,11.6,12.4])for(const sign of [1,-1]){
      let clear=true;
      for(let along=v-.01;along<=v+run+.01&&clear;along+=.15)for(const across of [-width/2-.15,0,width/2+.15]){
        const x=frame.centre[0]+frame.u[0]*across+frame.v[0]*sign*along,z=frame.centre[1]+frame.u[1]*across+frame.v[1]*sign*along;
        if((data.buildings??[]).some(b=>b!==building&&regionContains({polygon:b.polygon},x,z))){clear=false;break;}
      }
      if(clear)terrainCandidates.push({side:sign===-1?'north':'south',run});
    }
    const face=shared?(shared.side==='north'?-1:1):terrainCandidates[0]?.side==='north'?-1:terrainCandidates.length?1:null;if(face==null)throw new RangeError('No exposed source colonnade face: '+sourceKey);
    const offset=open?0:face*Math.max(0,v-hallLayout.centreInset),halfLength=open?Math.min(u,v)*.55:Math.max(.6,u-1.7);
    sites.push({...binding,id,sourceKeys:[sourceKey],sourcePolygon:building.polygon,frame,shape:open?(double?'open-double-pyramid':'open-single-pyramid'):'enclosed-hall',
      columnSpan:Math.max(1.6,Math.min(u,v)*1.5),roofs,levels:createBuildingLevels({id:id+'-levels',ownerId:binding.objectId,datum:'public-floor',dimensionsEstimated:true,
        metricBasis:'Existing metre source footprint; eaves and roof rises estimated from attributed as-built photos',points:bands.map(([id,elevationMeters,kind='cap'])=>({id,elevationMeters,kind,...(id==='public-floor'?{displayName:open?'亭内':'廊下'}:{})}))}),
      appearance:{frontAxis:'v',ceiling:true,palette:{...binding.palette,...(binding.mainRoof&&main?{roof:binding.mainRoof}:{})}},signLabel:open&&main?binding.name:null,
      claims:{selected:{footprintSource:'https://www.openstreetmap.org/'+sourceKey,heightMeters:top,source:binding.photo},rawSourceHeight:building.height,decision:'Source outline retained. Exterior height, colours, column layout and ridge profile are editable photo estimates; individual anonymous hall identity is not asserted.'},
      navigationOnly:true,sharedLanding:shared,...(!open?{hallLayout}:{}),port:{side:face===-1?'north':'south',width,terrainCandidates,...(shared?{sharedApproach:true,run:shared.run,terrainCandidates:null}:{})},publicPath:{axis:'x',offset,halfLength,width:open?2.2:hallLayout.clearWidth},
      dimensionsEstimated:['eave and ridge height','roof overhang and corner rise','column spacing','public terrace finish and entry stairs']});
  }
  return sites;
}
