import * as THREE from 'three';
// The pool owns lights; live chunk emitters own their positions. No per-chunk quota.
export function createEnvironmentLighting(parent,{capacity=4}={}){
 if(!Number.isInteger(capacity)||capacity<1||capacity>8)throw new RangeError('Invalid environment light capacity');
 const root=new THREE.Group();root.name='shared-street-light-pool';parent.add(root);const lights=Array.from({length:capacity},()=>{const l=new THREE.PointLight(0xffffff,0,14,2);l.visible=false;root.add(l);return l;});let mode='day',disposed=false,selected=[],clockGlow=null;
 function update(player,emitters){
  if(disposed)return;const near=(clockGlow!==null||mode==='night')?emitters.filter(e=>Math.hypot(e.x-player.x,e.z-player.z)<e.range).sort((a,b)=>(a.x-player.x)**2+(a.z-player.z)**2-((b.x-player.x)**2+(b.z-player.z)**2)||a.id.localeCompare(b.id)).slice(0,capacity):[];
  selected=near;for(let i=0;i<lights.length;i++){const l=lights[i],e=near[i];l.visible=clockGlow!==null||!!e;l.intensity=(e?.intensity??0)*(clockGlow??1);if(e){l.position.set(e.x,e.y,e.z);l.color.setHex(e.color);l.distance=e.range;l.userData.emitterId=e.id;}}
 }
 return{root,update,setLightingSample(sample){mode=sample.time;clockGlow=sample.glow.lamp;},setTime(value){const wasContinuous=clockGlow!==null;mode=value;clockGlow=null;if(wasContinuous||mode!=='night'){selected=[];for(const l of lights){l.visible=false;l.intensity=0;}}},evidence:()=>({capacity,mode,disposed,visible:lights.filter(l=>l.visible).length,selected:selected.map(e=>({...e})),positions:lights.filter(l=>l.visible).map(l=>({id:l.userData.emitterId,x:l.position.x,y:l.position.y,z:l.position.z}))}),dispose(){for(const l of lights)l.dispose();root.removeFromParent();root.clear();selected=[];disposed=true;}};
}
