// A citizen's data outlives a render instance. Temporary player interactions
// occupy a separate context; they never replace the underlying activity.
const SHIRTS=[0x577e89,0xb47759,0x7b8953,0x95728b,0xd4ae70];
const ROLES=['散步的市民','旅行者','附近的上班族'];
export function createCitizenState(id){
 if(typeof id!=='string'||!id)throw new TypeError('A citizen requires a stable identity');
 const seed=[...id].reduce((h,c)=>(Math.imul(h,31)+c.charCodeAt(0))>>>0,7);
 return{id,profile:{seed,shirt:SHIRTS[seed%5],name:ROLES[seed%3],speed:.8+(seed%3)*.2},
  activity:{kind:'walk',remaining:3+seed%5,cycle:0,heading:null},interruptions:{},phase:(seed%1000)/100,travel:null};
}
export function citizenActivity(citizen){
 const context=citizen.interruptions.photo??citizen.interruptions.conversation;
 return context?{...context,held:true}:{...citizen.activity,held:false};
}
export function holdCitizenActivity(citizen,key,context,heading){
 if(!['conversation','photo'].includes(key)||!['talk','selfie'].includes(context.kind))throw new TypeError('Unknown citizen interaction');
 if(!Number.isFinite(citizen.activity.heading)&&Number.isFinite(heading))citizen.activity.heading=heading;
 citizen.interruptions[key]={...context};
}
export function releaseCitizenActivity(citizen,key){delete citizen.interruptions[key];}

// The existing short ambient routine is retained behind this boundary until
// place-specific goals and affordances replace it. Solitary talk is excluded:
// a conversation requires the explicit partner context above.
export function advanceCitizenActivity(citizen,dt){
 if(!Number.isFinite(dt)||dt<0)throw new RangeError('Citizen time must be finite and nonnegative');
 citizen.phase+=dt;
 if(Object.keys(citizen.interruptions).length||dt===0)return;
 const activity=citizen.activity;activity.remaining-=dt;
 if(activity.remaining<=0){
  if(activity.kind==='walk'){activity.cycle++;activity.kind=['look','photo'][(citizen.profile.seed+activity.cycle)%2];}
  else activity.kind='walk';
  activity.remaining=2.4+((citizen.profile.seed>>>5)+activity.cycle)%30/10;
  activity.heading=null;
 }
}
