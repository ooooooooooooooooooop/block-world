// Reusable form is a model estimate. A species tag, an observed crown shape,
// dimensions and the placement of a real tree have separate evidence.
const freeze=o=>{if(o&&typeof o==='object'){Object.values(o).forEach(freeze);Object.freeze(o);}return o;};

// [x, bottom, z, width, height, depth], normalized to the crown envelope.
const VOXEL_CROWNS = {
 camphor: {
  tint:[0xafd8b2,0xc9efa9,0xf2f5bc],
  silhouette:[0,3,5],
  tiers:[[0,0,0,.62,.38,.56],[-.23,.16,.02,.50,.43,.61],[.22,.12,-.02,.54,.48,.69],
   [0,.35,0,.76,.35,.81],[-.08,.53,.08,.61,.31,.61],[.12,.68,-.05,.39,.32,.40]],
 },
 umbrella: {
  tint:[0xb4d9a0,0xd4e5a8,0xf0e6ac],
  silhouette:[0,5,6],
  tiers:[[0,0,0,.37,.50,.47],[-.29,.30,0,.42,.34,.66],[.27,.27,.02,.45,.40,.64],
   [.01,.32,-.24,.65,.33,.46],[-.02,.29,.27,.64,.34,.43],
   [0,.49,0,.86,.26,.74],[.05,.73,.04,.55,.27,.58]],
 },
 pine: {
  tint:[0x83c1ac,0x9ed3ac,0xb8d6b0],
  silhouette:[0,2,3,4],
  tiers:[[0,0,0,.98,.30,.70],[0,.013,0,.70,.30,.98],[.02,.25,-.01,.76,.29,.69],
   [-.02,.49,.01,.56,.29,.53],[.02,.73,0,.33,.27,.35]],
 },
 willow: {
  tint:[0xd0e3a0,0xe4eaa4,0xf3edab],
  silhouette:[0,2,4],
  tiers:[[0,.05,0,.54,.69,.61],[-.10,.58,.04,.66,.31,.65],[.07,.72,-.08,.46,.28,.45],
   [-.29,.07,.03,.32,.61,.46],[.31,0,-.08,.34,.66,.43],[-.01,.06,.30,.44,.60,.30],
   [.03,.14,-.28,.44,.56,.34]],
 },
};

function treeSeed(x,z,salt){
 let n=Math.imul(Math.round(x*10),374761393)^Math.imul(Math.round(z*10),668265263)^Math.imul(salt,1013904223);
 n=Math.imul(n^(n>>>13),1274126177);
 return ((n^(n>>>16))>>>0)/4294967296;
}

export function voxelTreeLook(x,z,habitat){
 const roll=treeSeed(x,z,1);
 const preferred=habitat==='riverbank'?'willow':habitat==='street'?'umbrella':habitat==='woodland'?'pine':'camphor';
 const shapes=Object.keys(VOXEL_CROWNS);
 const bias=habitat==='park'?.22:.43;
 const shape=roll<bias?preferred:shapes[Math.floor((roll-bias)/(1-bias)*shapes.length)];
 return {
  shape, yaw:treeSeed(x,z,2)*Math.PI*2, width:.78+treeSeed(x,z,3)*.48,
  height:.78+treeSeed(x,z,4)*.48, tint:treeSeed(x,z,5),
 };
}

const crownCornerDiameter=Object.fromEntries(Object.entries(VOXEL_CROWNS).map(([shape,{tiers}])=>[
 shape,2*Math.max(...tiers.map(([x,,z,sx,,sz])=>Math.hypot(Math.abs(x)+sx/2,Math.abs(z)+sz/2))),
]));

export function voxelTreeCrown(look,diameter,bottom,height,{fitRadius=false}={}){
 const {tiers,tint,silhouette}=VOXEL_CROWNS[look.shape];
 // Radius-fit crowns stay within the same circular envelope at every yaw.
 const w=fitRadius?diameter/crownCornerDiameter[look.shape]:diameter*look.width*(look.shape==='pine'?.81:1);
 const h=height*look.height;
 return tiers.map(([x,y,z,sx,sy,sz],i)=>({
  role:'leaf', position:[x*w,bottom+(y+sy/2)*h,z*w], size:[sx*w,sy*h,sz*w],
  tint:tint[(i+Math.floor(look.tint*tint.length))%tint.length],
  lodDetail:!silhouette.includes(i),
 }));
}
export const ENVIRONMENT_VARIANTS=freeze({
 'mature-broadleaf':{id:'mature-broadleaf',kind:'tree',form:'branching',stemRatio:.64,crownBaseRatio:.48,basis:'Mature multi-lobed canopy from documented mountain/river-side photographs; no species or individual-tree survey',reference:'https://www.enghunan.gov.cn/hneng/Tourism/TourHunan/Changsha_55545/TouristAttractions/202606/t20260611_33999264.html'},
 'spreading-crown':{id:'spreading-crown',kind:'tree',form:'spreading',stemRatio:.59,crownBaseRatio:.52,basis:'Photo-informed spreading broadleaf model; not a species or tree survey',reference:'https://www.hunantoday.cn/news/xhn/201902/14546786.html'},
 'ginkgo-upright':{id:'ginkgo-upright',kind:'tree',form:'tiered',stemRatio:.76,crownBaseRatio:.40,tierWidths:[1,.80,.58,.28],basis:'Upright juvenile-form estimate; an explicit Ginkgo source tag is not an observed age or crown measurement',reference:'https://lyj.hunan.gov.cn/tslm_71206/lykp/syjs/201512/t20151227_2594684.html'},
 'pruned-round':{id:'pruned-round',kind:'tree',form:'clipped',stemRatio:.51,crownBaseRatio:.40,tierWidths:[.52,.84,1,1,.84,.52],basis:'Photo-observed clipped standard crown; species unspecified',reference:'https://www.hunantoday.cn/news/xhn/201902/14546786.html'}
});
export function resolveEnvironmentVariant(record,{variants=ENVIRONMENT_VARIANTS}={}){
 let id=record.variant??null,selection=id?'authored-form':null;
 if(!id&&record.kind==='tree'&&(record.tags?.['species:wikidata']==='Q43284'||record.tags?.['species:wikipedia']==='zh:银杏')){id='ginkgo-upright';selection='species-tag-to-estimated-form';}
 if(!id&&record.profile==='plaza-tree'){id='spreading-crown';selection='profile-default';}
 if(!id)return null;const shape=variants[id];
 if(!shape||shape.id!==id||shape.kind!==record.kind||!['spreading','branching','tiered','clipped'].includes(shape.form)||!(shape.stemRatio>0&&shape.stemRatio<1&&shape.crownBaseRatio>0&&shape.crownBaseRatio<1)||!['spreading','branching'].includes(shape.form)&&(!Array.isArray(shape.tierWidths)||shape.tierWidths.length<2||shape.tierWidths.some(w=>!Number.isFinite(w)||w<=0||w>1)||Math.max(...shape.tierWidths)!==1))throw new RangeError('Invalid environment variant');
 return{id,selection,shape,basis:record.formSource??{state:'model-estimate',source:shape.reference,explanation:shape.basis}};
}
export function environmentCrownRadius(object){return object.kind==='tree'||object.profile==='canopy-proxy'?object.dimensions.crownDiameter*(object.scale??object.dimensions.scale??1)/2:0;}

// Feet at local zero. Extents of each completed form equal the declared metres;
// instance UVs, source crown suppression and solid parts consume those metres.
export function treeVariantParts(object){
 if(!object.form||object.kind!=='tree')return null;const {shape}=object.form,d=object.dimensions,s=object.scale??d.scale??1,h=d.height,w=d.crownDiameter,parts=[];
 const box=(role,x,y,z,width,height,depth,solid=false)=>parts.push({role,position:[x*s,(y+height/2)*s,z*s],size:[width*s,height*s,depth*s],solid});
 const beam=(role,a,b,width,solid=false)=>parts.push({role,from:a.map(v=>v*s),to:b.map(v=>v*s),width:width*s,solid});
 box('bark',0,0,0,d.trunkDiameter,h*shape.stemRatio,d.trunkDiameter,true);
 if(object.stabilisation==='tripod'){
  const root = d.trunkDiameter;
  box('bark',0,0,0,root*1.75,.13,root*1.65);parts.at(-1).detailOf=0;
  box('bark',0,.13,0,root*1.35,.18,root*1.3);parts.at(-1).detailOf=0;
  if(object.profile==='plaza-tree'){
   const pit=Math.min(d.supportRadius,root*2.8),edge=Math.min(.09,pit*.18);
   for(const side of [-1,1]){
    box('bark',side*(pit-edge)/2,0,0,edge,.07,pit);
    parts.at(-1).detailOf=0;
    box('bark',0,0,side*(pit-edge)/2,pit-2*edge,.07,edge);
    parts.at(-1).detailOf=0;
   }
  }
  for(let k=0;k<3;k++){
   const a=k*Math.PI*2/3, x=Math.cos(a)*d.supportRadius, z=Math.sin(a)*d.supportRadius;
   beam('wood',[x,0,z],[0,d.supportHeight,0],d.supportWidth,true);
  }
 }
 const base=h*shape.crownBaseRatio,crown=h-base;
 if(shape.form==='branching'){
  const seed=object.variationSeed??.5;
  for(let i=0;i<7;i++){
   const a=i*Math.PI*2/7+seed*1.7,r=w*(i%2?.22:.28),x=Math.cos(a)*r,z=Math.sin(a)*r,lo=base+crown*(.06+(i%3)*.09),cw=w*(.42+(i%3)*.055),ch=crown*(.52+(i%2)*.10);
   box('leaf',x,lo,z,cw,ch,cw*.88);box('leaf',x,lo+ch*.18,z,cw*.73,ch*.68,cw*1.08);
   beam('bark',[0,h*.34,0],[x,lo+ch*.28,z],d.trunkDiameter*.4);
  }
  box('leaf',0,base+crown*.38,0,w*.53,crown*.62,w*.54);
  const leaves=parts.filter(p=>p.role==='leaf');for(const axis of[0,2]){const lo=Math.min(...leaves.map(p=>p.position[axis]-p.size[axis]/2)),hi=Math.max(...leaves.map(p=>p.position[axis]+p.size[axis]/2)),factor=w*s/(hi-lo);for(const p of leaves){p.position[axis]=(p.position[axis]-(lo+hi)/2)*factor;p.size[axis]*=factor;}}
 }else if(shape.form==='spreading'){
  box('leaf',0,base+.12*crown,0,w*.82,crown*.64,w*.82);box('leaf',0,base+.65*crown,0,w*.60,crown*.35,w*.60);
  for(const [x,z]of[[1,0],[-1,0],[0,1],[0,-1]]){box('leaf',x*w*.23,base,z*w*.23,w*.54,crown*.60,w*.54);beam('bark',[0,h*.38,0],[x*w*.28,h*.72,z*w*.28],d.trunkDiameter*.5);}
  for(const x of[-1,1])for(const z of[-1,1])box('leaf',x*w*.18,base+crown*.14,z*w*.18,w*.48,crown*.65,w*.48);
 }else{
  const step=crown/shape.tierWidths.length;
  shape.tierWidths.forEach((ratio,i)=>{const size=w*ratio,y=base+i*step;
   if(shape.form==='clipped'){
    box('leaf',0,y,0,size*.66,step,size);for(const side of[-1,1])box('leaf',side*size*.415,y,0,size*.17,step,size*.66);
   }else{box('leaf',0,y,0,size,step,size*.70);box('leaf',0,y,0,size*.70,step,size);if(i<3)for(const side of[-1,1])beam('bark',[0,y-.05*h,0],[side*size*.35,y+step*.42,0],d.trunkDiameter*.32);}
  });
 }
 return parts;
}
