// Reusable form is a model estimate. A species tag, an observed crown shape,
// dimensions and the placement of a real tree have separate evidence.
const freeze=o=>{if(o&&typeof o==='object'){Object.values(o).forEach(freeze);Object.freeze(o);}return o;};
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
